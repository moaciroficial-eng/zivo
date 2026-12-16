import { createClient as createAdmin } from '@supabase/supabase-js'
import { autorizadoPorSegredo } from '@/lib/seguranca'
import { NextRequest, NextResponse } from 'next/server'
import { sendWhatsAppMessage, type WhatsAppCreds } from '@/lib/whatsapp'
import { enviarOferta } from '@/lib/agentes/envio'
import { getLoja } from '@/lib/loja'

/* {saudacao} → saudação pela hora do Brasil */
function saudacaoBR(): string {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(new Date()))
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

export async function GET(request: NextRequest) {
  /* Só a Vercel (cron) pode chamar quando CRON_SECRET está configurado */
  if (!autorizadoPorSegredo(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  const admin = createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  /* Busca mensagens pendentes com enviar_em já vencido */
  /* Só lembretes de campanha: o agradecimento pós-venda já é enviado na hora
     por /api/pos-venda (window-aware). Processar pos_venda aqui duplicaria. */
  const { data: pendentes } = await admin
    .from('mensagens_agendadas')
    .select('id, user_id, tipo, cliente_id, venda_id, conteudo, foto_url')
    .eq('enviada', false)
    .eq('tipo', 'campanha_lembrete')
    .lte('enviar_em', new Date().toISOString())
    .order('enviar_em', { ascending: true })
    .limit(80)

  if (!pendentes?.length) {
    return NextResponse.json({ ok: true, processadas: 0 })
  }

  let enviadas = 0
  let erros = 0

  /* Cache de credenciais por loja (fallback env dentro de getLoja/resolverCreds) */
  const credsCache = new Map<string, WhatsAppCreds | undefined>()
  async function credsDaLoja(uid: string): Promise<WhatsAppCreds | undefined> {
    if (credsCache.has(uid)) return credsCache.get(uid)
    let creds: WhatsAppCreds | undefined
    try { creds = (await getLoja(admin, uid))?.creds } catch { creds = undefined }
    credsCache.set(uid, creds)
    return creds
  }

  for (const msg of pendentes) {
    try {
      /* Busca o whatsapp_contato vinculado ao cliente */
      const { data: contato } = await admin
        .from('whatsapp_contatos')
        .select('id, phone, nome')
        .eq('user_id', msg.user_id)
        .eq('cliente_id', msg.cliente_id)
        .maybeSingle()

      if (!contato?.phone) {
        await admin.from('mensagens_agendadas').update({
          enviada: true, enviada_em: new Date().toISOString(),
          erro: 'cliente sem whatsapp vinculado',
        }).eq('id', msg.id)
        continue
      }

      /* Busca config da loja para personalizar */
      const { data: config } = await admin
        .from('loja_config').select('nome_loja').eq('user_id', msg.user_id).maybeSingle()

      const nomeLoja = config?.nome_loja ?? 'MADS'
      const nomeCliente = contato.nome?.split(' ')[0] ?? 'você'
      const creds = await credsDaLoja(msg.user_id)

      /* ── LEMBRETE DE CAMPANHA: usa a copy salva, window-aware (quente=texto,
         frio=template) e manda a foto do lembrete se tiver. ── */
      if (msg.tipo === 'campanha_lembrete') {
        const texto = String(msg.conteudo || '').replace(/\{saudacao\}/gi, saudacaoBR()).replace(/\{nome\}/gi, nomeCliente)
        if (!texto.trim()) {
          await admin.from('mensagens_agendadas').update({ enviada: true, enviada_em: new Date().toISOString(), erro: 'sem conteudo' }).eq('id', msg.id)
          continue
        }
        const r = await enviarOferta(admin, {
          userId: msg.user_id, contatoId: contato.id, phone: contato.phone,
          texto, templateName: 'novidade_loja',
          templateVars: [nomeCliente, nomeLoja, texto.replace(/\s+/g, ' ').slice(0, 88)],
          fotoUrl: msg.foto_url ?? null, templateFotoName: 'oferta_com_foto', creds,
        })
        await admin.from('mensagens_agendadas').update({
          enviada: true, enviada_em: new Date().toISOString(), erro: r.ok ? null : (r.erro ?? 'falha'),
        }).eq('id', msg.id)
        if (r.ok) enviadas++; else erros++
        continue
      }

      let mensagem = ''
      if (msg.tipo === 'pos_venda') {
        mensagem = `Oi ${nomeCliente}! 😊 Obrigada pela sua compra na ${nomeLoja}! Foi um prazer te atender. Qualquer dúvida é só chamar por aqui. Até a próxima! 🛍️`
      }

      if (!mensagem) continue

      const { messageId } = await sendWhatsAppMessage({ phone: contato.phone, message: mensagem, creds })

      /* Salva mensagem no histórico */
      const { data: contatoCompleto } = await admin
        .from('whatsapp_contatos').select('id').eq('phone', contato.phone).eq('user_id', msg.user_id).maybeSingle()

      if (contatoCompleto?.id) {
        const timestamp = new Date().toISOString()
        await admin.from('whatsapp_mensagens').insert({
          user_id: msg.user_id, contato_id: contatoCompleto.id, message_id: messageId ?? null,
          direcao: 'enviada', tipo: 'texto',
          conteudo: mensagem, status: 'enviada', timestamp,
          raw: { origem: 'ia' },
        })
        await admin.from('whatsapp_contatos').update({
          ultima_mensagem: mensagem, ultima_mensagem_at: timestamp,
        }).eq('id', contatoCompleto.id)
      }

      await admin.from('mensagens_agendadas').update({
        enviada: true, enviada_em: new Date().toISOString(),
      }).eq('id', msg.id)

      enviadas++
    } catch (err) {
      await admin.from('mensagens_agendadas').update({
        enviada: true, enviada_em: new Date().toISOString(),
        erro: String(err),
      }).eq('id', msg.id)
      erros++
    }
  }

  return NextResponse.json({ ok: true, processadas: enviadas, erros })
}
