import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { sendWhatsAppAudio } from '@/lib/whatsapp'
import { getLoja } from '@/lib/loja'
import { logErro } from '@/lib/log-erro'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

/* Envia uma nota de voz pelo inbox do Terny. O navegador já converteu pra
   OGG/Opus e subiu em audios/<uid>/... antes de chamar aqui -- esta rota só
   dispara pela Cloud API e salva o histórico. Só na janela de 24h. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  let phone: string, audioUrl: string, contatoId: string | undefined, duracaoSeg: number | undefined
  try {
    const body = await request.json()
    phone      = body.phone
    audioUrl   = body.audioUrl
    contatoId  = body.contatoId
    duracaoSeg = typeof body.duracaoSeg === 'number' ? body.duracaoSeg : undefined
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 })
  }
  if (!phone || !audioUrl) return new NextResponse('phone e audioUrl são obrigatórios', { status: 400 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  /* contatoId tem que ser da loja logada, e o telefone sai do contato —
     não dá pra registrar envio na conversa de outra loja. */
  if (contatoId) {
    const { data: contato } = await admin.from('whatsapp_contatos').select('id, phone')
      .eq('id', contatoId).eq('user_id', tenantId).maybeSingle()
    if (!contato) return new NextResponse('Contato não encontrado.', { status: 404 })
    phone = contato.phone
  }
  const loja = await getLoja(admin, tenantId).catch(() => null)

  let messageId: string | undefined
  try {
    const r = await sendWhatsAppAudio({ phone, audioUrl, creds: loja?.creds, userId: tenantId })
    messageId = r.messageId
  } catch (err) {
    await logErro('whatsapp/send-audio', err, { phone }, tenantId)
    return new NextResponse(String(err), { status: 500 })
  }

  try {
    let cId = contatoId
    if (!cId) {
      const normalized = phone.replace(/\D/g, '')
      const number = normalized.startsWith('55') ? normalized : `55${normalized}`
      const { data: c } = await admin.from('whatsapp_contatos').select('id')
        .eq('user_id', tenantId).eq('phone', number).maybeSingle()
      cId = c?.id
    }
    if (cId) {
      const timestamp = new Date().toISOString()
      const preview = '🎵 Áudio'
      await admin.from('whatsapp_mensagens').insert({
        user_id: tenantId,
        contato_id: cId,
        message_id: messageId ?? null,
        direcao: 'enviada',
        tipo: 'audio',
        conteudo: preview,
        status: 'enviada',
        timestamp,
        raw: { audio: { audioUrl, duracaoSeg: duracaoSeg ?? null } },
      })
      await admin.from('whatsapp_contatos').update({
        ultima_mensagem: preview, ultima_mensagem_at: timestamp,
      }).eq('id', cId).eq('user_id', tenantId)
    }
  } catch (err) {
    await logErro('whatsapp/send-audio:save', err, undefined, tenantId)
  }

  return NextResponse.json({ ok: true })
}
