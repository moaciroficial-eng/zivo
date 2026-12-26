import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { sendWhatsAppImage } from '@/lib/whatsapp'
import { getLoja } from '@/lib/loja'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

/* Envia uma imagem pelo inbox do Terny (dono respondendo o cliente).
   Imagem livre só funciona dentro da janela de 24h — se a conversa estiver
   fechada, a Meta rejeita (aí seria preciso template com header de imagem). */

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  let phone: string, imageUrl: string, caption: string | undefined, contatoId: string | undefined, ofertaId: string | undefined
  try {
    const body = await request.json()
    phone     = body.phone
    imageUrl  = body.imageUrl
    caption   = body.caption
    contatoId = body.contatoId
    ofertaId  = body.ofertaId
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 })
  }
  if (!phone || !imageUrl) return new NextResponse('phone e imageUrl são obrigatórios', { status: 400 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const loja = await getLoja(admin, tenantId).catch(() => null)

  let messageId: string | undefined
  try {
    const r = await sendWhatsAppImage({ phone, imageUrl, caption: caption || undefined, creds: loja?.creds })
    messageId = r.messageId
  } catch (err) {
    console.error('Erro ao enviar imagem WhatsApp:', err)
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
      const preview = caption?.trim() || '📷 Imagem'
      await admin.from('whatsapp_mensagens').insert({
        user_id: tenantId,
        contato_id: cId,
        message_id: messageId ?? null,
        direcao: 'enviada',
        tipo: 'imagem',
        conteudo: preview,
        status: 'enviada',
        timestamp,
        raw: { image: { imageUrl, caption: caption ?? null, ofertaId: ofertaId ?? null } },
      })
      await admin.from('whatsapp_contatos').update({
        ultima_mensagem: preview, ultima_mensagem_at: timestamp,
      }).eq('id', cId).eq('user_id', tenantId)
    }
  } catch (err) {
    console.error('Erro ao salvar imagem no banco:', err)
  }

  return NextResponse.json({ ok: true })
}
