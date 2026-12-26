import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { sendWhatsAppMessage } from '@/lib/whatsapp'
import { logErro } from '@/lib/log-erro'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'
import { bloqueioBilling } from '@/lib/acesso-loja'

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id
  if (ctx) { const bloqueio = await bloqueioBilling(ctx); if (bloqueio) return bloqueio }

  let phone: string, message: string, contatoId: string | undefined, contextMessageId: string | undefined
  try {
    const body = await request.json()
    phone     = body.phone
    message   = body.message
    contatoId = body.contatoId
    contextMessageId = body.contextMessageId
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 })
  }

  if (!phone || !message) {
    return new NextResponse('phone e message são obrigatórios', { status: 400 })
  }

  let messageId: string | undefined
  try {
    const result = await sendWhatsAppMessage({ phone, message, userId: tenantId, contextMessageId })
    messageId = result.messageId
  } catch (err) {
    await logErro('whatsapp/send', err, { phone }, tenantId)
    return new NextResponse(String(err), { status: 500 })
  }

  /* Salva a mensagem enviada no banco para aparecer no histórico */
  try {
    const admin = createAdmin(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    /* Descobre o contato se não foi passado */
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
      const { data: c } = await admin
        .from('whatsapp_contatos')
        .select('id')
        .eq('user_id', tenantId)
        .eq('phone', number)
        .maybeSingle()
      cId = c?.id
    }

    if (cId) {
      const timestamp = new Date().toISOString()
      await admin.from('whatsapp_mensagens').insert({
        user_id:    tenantId,
        contato_id: cId,
        message_id: messageId ?? null,
        direcao:    'enviada',
        tipo:       'texto',
        conteudo:   message,
        status:     'enviada',
        timestamp,
        /* Envio manual do dono na tela: origem explícita pro agente
           vendedor parar na hora e não responder por cima. */
        raw: { origem: 'humano', ...(contextMessageId ? { context: { id: contextMessageId } } : {}) },
      })
      await admin.from('whatsapp_contatos').update({
        ultima_mensagem:    message,
        ultima_mensagem_at: timestamp,
      }).eq('id', cId).eq('user_id', tenantId)

      /* Dono respondeu esse cliente → tira ele da fila "para responder" */
      await admin.from('atendimento_escalacoes')
        .update({ status: 'respondida', updated_at: timestamp })
        .eq('user_id', tenantId).eq('contato_id', cId).eq('status', 'pendente')
        .then(() => {}, () => {})
    }
  } catch (err) {
    console.error('Erro ao salvar mensagem no banco:', err)
    /* Não falha a resposta — mensagem foi enviada com sucesso */
  }

  return NextResponse.json({ ok: true })
}
