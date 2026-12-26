import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { sendWhatsAppDocument } from '@/lib/whatsapp'
import { getLoja } from '@/lib/loja'
import { logErro } from '@/lib/log-erro'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

/* Envia um documento (PDF/arquivo) pelo inbox do Terny. Só na janela de 24h. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  let phone: string, documentUrl: string, filename: string | undefined, caption: string | undefined, contatoId: string | undefined
  try {
    const body = await request.json()
    phone       = body.phone
    documentUrl = body.documentUrl
    filename    = body.filename
    caption     = body.caption
    contatoId   = body.contatoId
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 })
  }
  if (!phone || !documentUrl) return new NextResponse('phone e documentUrl são obrigatórios', { status: 400 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const loja = await getLoja(admin, tenantId).catch(() => null)

  let messageId: string | undefined
  try {
    const r = await sendWhatsAppDocument({ phone, documentUrl, filename: filename || undefined, caption: caption || undefined, creds: loja?.creds })
    messageId = r.messageId
  } catch (err) {
    await logErro('whatsapp/send-documento', err, { phone }, tenantId)
    return new NextResponse(String(err), { status: 500 })
  }

  try {
    let cId = contatoId
    /* contatoId do corpo só vale se for contato DESTA loja (anti-IDOR):
       sem isso, mensagem gravava no histórico de contato de outra loja. */
    if (cId) {
      const { data: contatoDaLoja } = await admin
        .from('whatsapp_contatos').select('id')
        .eq('id', cId).eq('user_id', tenantId).maybeSingle()
      if (!contatoDaLoja) cId = undefined
    }
    if (!cId) {
      const normalized = phone.replace(/\D/g, '')
      const number = normalized.startsWith('55') ? normalized : `55${normalized}`
      const { data: c } = await admin.from('whatsapp_contatos').select('id')
        .eq('user_id', tenantId).eq('phone', number).maybeSingle()
      cId = c?.id
    }
    if (cId) {
      const timestamp = new Date().toISOString()
      const preview = filename?.trim() || caption?.trim() || '📄 Documento'
      await admin.from('whatsapp_mensagens').insert({
        user_id: tenantId,
        contato_id: cId,
        message_id: messageId ?? null,
        direcao: 'enviada',
        tipo: 'documento',
        conteudo: preview,
        status: 'enviada',
        timestamp,
        raw: { document: { url: documentUrl, fileName: filename ?? null, caption: caption ?? null } },
      })
      await admin.from('whatsapp_contatos').update({
        ultima_mensagem: preview, ultima_mensagem_at: timestamp,
      }).eq('id', cId).eq('user_id', tenantId)
    }
  } catch (err) {
    await logErro('whatsapp/send-documento:save', err, undefined, tenantId)
  }

  return NextResponse.json({ ok: true })
}
