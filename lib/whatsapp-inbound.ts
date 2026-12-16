import { after } from 'next/server'
import { sendWhatsAppMessage, normalizarTelefoneBR } from '@/lib/whatsapp'
import { varrerConversasPendentes } from '@/lib/agentes/varredura'
import { processarQualificacao } from '@/lib/agentes/qualificacao'
import { processarPorteiro } from '@/lib/agentes/porteiro'
import { logErro } from '@/lib/log-erro'
import { enviarPushParaUsuario } from '@/lib/push'

/* ══════════════════════════════════════════════════════════════
   PIPELINE DE MENSAGEM RECEBIDA — compartilhado entre provedores

   Recebe o payload já NORMALIZADO no formato "raiz da Z-API"
   (phone, fromMe, isGroup, type=ReceivedCallback/…, messageId,
   senderName, momment, e o conteúdo em text/image/audio/…). A rota
   da Meta traduz o formato dela pra este shape antes de chamar aqui,
   então toda a lógica de matching/dono/tarefa/atendimento é única.
   ══════════════════════════════════════════════════════════════ */

function extractConteudo(body: Record<string, unknown>): { conteudo: string | null; tipo: string } {
  if (body.text)     return { conteudo: (body.text as Record<string,unknown>).message as string ?? null, tipo: 'texto' }
  if (body.image)    return { conteudo: (body.image as Record<string,unknown>).caption as string ?? '📷 Imagem', tipo: 'imagem' }
  if (body.video)    return { conteudo: (body.video as Record<string,unknown>).caption as string ?? '🎥 Vídeo', tipo: 'video' }
  if (body.audio)    return { conteudo: '🎵 Áudio', tipo: 'audio' }
  if (body.document) return { conteudo: (body.document as Record<string,unknown>).fileName as string ?? '📄 Documento', tipo: 'documento' }
  if (body.sticker)  return { conteudo: '🎯 Figurinha', tipo: 'sticker' }
  if (body.location) return { conteudo: `📍 ${(body.location as Record<string,unknown>).name ?? 'Localização'}`, tipo: 'localizacao' }
  if (body.contact)  return { conteudo: '👤 Contato', tipo: 'contato' }
  if (body.reaction) {
    const emoji = String((body.reaction as Record<string,unknown>).emoji ?? '')
    return { conteudo: emoji ? `reagiu ${emoji}` : 'removeu a reação', tipo: 'reacao' }
  }
  return { conteudo: null, tipo: 'desconhecido' }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function processarEventoInbound(supabase: any, userId: string, payload: Record<string, unknown>): Promise<void> {
  /* Normaliza phone: sempre com código do país 55 e com o 9 do celular brasileiro */
  const rawPhone = typeof payload.phone === 'string' ? payload.phone.replace(/\D/g, '') : null
  const phoneWith55 = rawPhone ? (rawPhone.startsWith('55') ? rawPhone : `55${rawPhone}`) : null
  /* Adiciona o 9 se for celular BR sem ele: 55 + 2 DDD + 8 dígitos começando em 6-9 = 12 dígitos */
  const phone = phoneWith55 && phoneWith55.length === 12 && /^55\d{2}[6-9]/.test(phoneWith55)
    ? `${phoneWith55.slice(0, 4)}9${phoneWith55.slice(4)}`
    : phoneWith55
  const fromMe   = Boolean(payload.fromMe)
  const isGroup  = Boolean(payload.isGroup)
  const msgType  = payload.type as string | undefined

  /* Ignora grupos, broadcasts e pings sem telefone */
  if (!phone || isGroup) return

  /* Status updates (delivery/read/falha) -- também espelha no disparo em
     massa (disparo_template_envios), se o message_id for de um disparo. */
  if (msgType === 'DeliveryCallback' || msgType === 'ReadCallback' || msgType === 'MessageStatusCallback' || msgType === 'FailedCallback') {
    const msgId = payload.messageId as string | undefined
    if (!msgId) return

    if (msgType === 'FailedCallback') {
      const erro = payload.erro as Record<string, unknown> | null | undefined
      const motivo = (payload.motivo as string | undefined) ?? 'Falha no envio'
      console.error(`[inbound] Falha no envio (wamid=${msgId}):`, JSON.stringify(erro))
      /* Guarda o erro dentro do raw -- sem coluna nova, só mescla no que já existe
         (update() substitui a coluna inteira, por isso lê antes de escrever). */
      const { data: atual } = await supabase.from('whatsapp_mensagens').select('raw').eq('message_id', msgId).maybeSingle()
      const rawAtual = (atual?.raw as Record<string, unknown> | null) ?? {}
      await supabase.from('whatsapp_mensagens').update({ status: 'falhou', raw: { ...rawAtual, erro } }).eq('message_id', msgId)
      await supabase.from('disparo_template_envios')
        .update({ status: 'falhou', motivo_falha: motivo, updated_at: new Date().toISOString() })
        .eq('message_id', msgId)
      return
    }

    const status = msgType === 'ReadCallback' ? 'lida' : 'entregue'
    await supabase.from('whatsapp_mensagens').update({ status }).eq('message_id', msgId)
    const statusDisparo = msgType === 'ReadCallback' ? 'lido' : 'entregue'
    await supabase.from('disparo_template_envios')
      .update({ status: statusDisparo, updated_at: new Date().toISOString() })
      .eq('message_id', msgId)
    return
  }

  /* Mensagens recebidas e enviadas */
  if (msgType !== 'ReceivedCallback' && msgType !== 'SentCallback') return

  const messageId  = payload.messageId as string | undefined
  const senderName = payload.senderName as string | null | undefined
  const momment    = payload.momment as number | undefined
  const timestamp  = new Date(momment ?? Date.now()).toISOString()
  const direcao    = fromMe ? 'enviada' : 'recebida'
  const { conteudo, tipo } = extractConteudo(payload)
  const creds = (payload.__creds as import('@/lib/whatsapp').WhatsAppCreds | undefined)
  /* NUNCA gravar credencial no banco: __creds é só transporte interno do
     webhook; o raw vai pro banco e é lido no navegador. */
  const { __creds: _descartar, ...payloadSemCreds } = payload as Record<string, unknown>

  /* Deduplicação: ignora se messageId já foi processado */
  if (messageId) {
    const { data: jaExiste } = await supabase
      .from('whatsapp_mensagens')
      .select('id')
      .eq('message_id', messageId)
      .maybeSingle()
    if (jaExiste) {
      console.log(`[inbound] Mensagem duplicada ignorada: ${messageId}`)
      return
    }
  }

  /* Detecção do dono ANTES de qualquer processamento
     Fontes: env var + loja_config (DB) para garantir que funciona */
  const baseUrl       = process.env.NEXT_PUBLIC_APP_URL ?? 'https://zivo-navy.vercel.app'
  const cleanUserId   = (userId ?? '').replace(/^﻿/, '').trim()
  const envOwnerPhone = (process.env.OWNER_PHONE ?? '').replace(/\D/g, '')
  const { data: cfg } = await supabase.from('loja_config').select('owner_phone').eq('user_id', cleanUserId).maybeSingle()
  const dbOwnerPhone  = (cfg?.owner_phone ?? '').replace(/\D/g, '')
  /* Telefone do env só vale pra loja original (WHATSAPP_USER_ID) — loja nova
     sem owner_phone NÃO trata o fundador como dono dela. */
  const ehLojaOriginal = !!process.env.WHATSAPP_USER_ID && cleanUserId === process.env.WHATSAPP_USER_ID.replace(/^\uFEFF/, '').trim()
  const ownerPhone    = dbOwnerPhone || (ehLojaOriginal ? envOwnerPhone : '')

  const phoneLimpo    = phone.replace(/\D/g, '')
  /* Dono = DDD + número (11 dígitos). Só os 8 finais casaria cliente de
     outro DDD com o dono. */
  const isOwner       = ownerPhone.length >= 10 && phoneLimpo.slice(-11) === ownerPhone.slice(-11)

  /* Se for o dono mensangendo a loja: rota para comandos ou escalação, nunca atendimento */
  if (direcao === 'recebida' && isOwner && conteudo) {
    console.log(`[inbound] Dono detectado: ${phone}`)

    /* Salva a mensagem do dono no histórico — SEMPRE no contato canônico do dono
       (mesmo telefone normalizado que o owner/comando e o resumo usam), senão a
       conversa "Você" racha em dois contatos e a última mensagem some da ordem. */
    const donoPhone = normalizarTelefoneBR(ownerPhone) || phone
    const { data: contatoDono } = await supabase
      .from('whatsapp_contatos')
      .upsert({ user_id: cleanUserId, phone: donoPhone, nome: 'Você', ultima_mensagem: conteudo, ultima_mensagem_at: timestamp },
        { onConflict: 'user_id,phone', ignoreDuplicates: false })
      .select('id').single()
    if (contatoDono?.id && messageId) {
      await supabase.from('whatsapp_mensagens').upsert({
        user_id: cleanUserId, contato_id: contatoDono.id,
        message_id: messageId, direcao: 'recebida', tipo, conteudo,
        status: 'recebida', timestamp, raw: payloadSemCreds,
      }, { onConflict: 'message_id', ignoreDuplicates: true })
    }

    /* SEGURANÇA: a mensagem do dono NUNCA é encaminhada sozinha pra um cliente.
       Antes, qualquer msg do dono era "encaminhada" pra escalação pendente mais
       recente (caso Márcia: o dono só queria copiar e o Terny mandou pra ela).
       Agora TODA mensagem do dono vai pro comando/gerente. Pra responder um
       cliente, o dono usa a tela do WhatsApp no Terny (envio explícito). */
    after(fetch(`${baseUrl}/api/owner/comando`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.WEBHOOK_SECRET ?? ''}` },
      body: JSON.stringify({ userId: cleanUserId, mensagem: conteudo, ownerPhone }),
    }).catch(e => logErro('inbound:owner-comando', e, undefined, cleanUserId)))
    return
  }

  /* Matching automático com cliente pelo telefone.
     O telefone é guardado em formatos mistos (importado normalizado; manual
     como o dono digitou), então casamos por dígitos. Se mais de um cliente
     bate no fim do número, desempatamos pelo número COMPLETO — e se continuar
     ambíguo, NÃO casamos (melhor sem vínculo do que vincular no cliente errado). */
  let clienteId: string | null = null
  const phoneDig = phone.replace(/\D/g, '')
  const soDig = (t: string | null | undefined) => (t ?? '').replace(/\D/g, '')
  const { data: candidatos } = await supabase
    .from('clientes')
    .select('id, nome, telefone')
    .eq('user_id', cleanUserId)
    .filter('telefone', 'ilike', `%${phoneDig.slice(-8)}`)
    .limit(5)
  let clienteMatch: { id: string; nome: string | null } | null = null
  const lista = (candidatos ?? []) as { id: string; nome: string | null; telefone: string | null }[]
  if (lista.length === 1) {
    clienteMatch = lista[0]
  } else if (lista.length > 1) {
    clienteMatch =
      lista.find(c => soDig(c.telefone).slice(-11) === phoneDig.slice(-11)) ??
      lista.find(c => soDig(c.telefone).slice(-9) === phoneDig.slice(-9)) ??
      null  // ambíguo → não vincula pra não errar de cliente
  }
  if (clienteMatch) clienteId = clienteMatch.id

  const funilEtapa = clienteId ? 'fundo' : 'topo'
  const nomeContato = senderName ?? clienteMatch?.nome ?? phone

  /* Verifica se vem de link de campanha */
  let campanhaId: string | null = null
  if (!fromMe && conteudo) {
    const { data: camp } = await supabase
      .from('campanhas')
      .select('id')
      .eq('user_id', cleanUserId)
      .filter('link_rastreamento', 'ilike', `%${conteudo.slice(0, 30)}%`)
      .maybeSingle()
    if (camp) campanhaId = camp.id
  }

  /* Upsert contato */
  const upsertData: Record<string, unknown> = {
    user_id: cleanUserId,
    phone,
    nome: nomeContato,
    ultima_mensagem: conteudo ?? tipo,
    ultima_mensagem_at: timestamp,
    cliente_id: clienteId,
    funil_etapa: funilEtapa,
  }
  if (campanhaId) upsertData.campanha_id = campanhaId

  const { data: contato, error: contatoErr } = await supabase
    .from('whatsapp_contatos')
    .upsert(upsertData, { onConflict: 'user_id,phone', ignoreDuplicates: false })
    .select('id, nao_lidas, foto_url')
    .single()

  if (contatoErr || !contato) {
    console.error('Erro upsert contato:', contatoErr)
    return
  }

  /* Busca foto de perfil se o contato for novo (sem foto) — só Z-API */
  const zapiInstance = process.env.ZAPI_INSTANCE_ID
  const zapiToken    = process.env.ZAPI_TOKEN
  const contatoAtual = contato as { id: string; nao_lidas: number; foto_url?: string | null }
  if (!contatoAtual.foto_url && !fromMe && (creds?.provider ?? 'zapi') !== 'meta' && zapiInstance && zapiToken) {
    try {
      const number = phone.startsWith('55') ? phone : `55${phone}`
      const fotoRes = await fetch(
        `https://api.z-api.io/instances/${zapiInstance}/token/${zapiToken}/profile-picture?phone=${number}`,
        { cache: 'no-store', headers: { 'Client-Token': (process.env.ZAPI_CLIENT_TOKEN ?? zapiToken).replace(/^﻿/, '').trim() } }
      )
      if (fotoRes.ok) {
        const fotoData = await fotoRes.json()
        const fotoUrl = fotoData?.link ?? fotoData?.photo ?? fotoData?.url ?? null
        if (fotoUrl) {
          await supabase.from('whatsapp_contatos').update({ foto_url: fotoUrl }).eq('id', contato.id)
        }
      }
    } catch { /* silencioso */ }
  }

  /* Incrementa não lidas */
  if (direcao === 'recebida') {
    await supabase
      .from('whatsapp_contatos')
      .update({ nao_lidas: ((contato.nao_lidas as number) ?? 0) + 1 })
      .eq('id', contato.id)
  }

  /* Áudio de cliente nasce aguardando transcrição da Muse (fila da
     portinha /api/agente/audios/pendentes). Sem pedido pra digitar:
     a Muse ouve, transcreve e responde o cliente. */
  if (direcao === 'recebida' && (tipo === 'audio' || tipo === 'ptt')) {
    const aud = ((payloadSemCreds.audio ?? {}) as Record<string, unknown>)
    payloadSemCreds.audio = { ...aud, transcricao_status: 'pendente' }
  }

  /* Insere mensagem */
  await supabase.from('whatsapp_mensagens').upsert(
    {
      user_id:    cleanUserId,
      contato_id: contato.id,
      message_id: messageId,
      direcao,
      tipo,
      conteudo,
      status: fromMe ? 'enviada' : 'recebida',
      timestamp,
      raw: payloadSemCreds,
    },
    { onConflict: 'message_id', ignoreDuplicates: true },
  )

  /* Se for lead de campanha, registra em campanha_leads */
  if (campanhaId && !fromMe) {
    await supabase.from('campanha_leads').upsert(
      {
        user_id: cleanUserId,
        campanha_id: campanhaId,
        contato_id: contato.id,
        cliente_id: clienteId,
        phone,
        nome: nomeContato,
        status: 'novo',
      },
      { onConflict: 'campanha_id,phone' as never, ignoreDuplicates: true },
    )
  }

  /* Opt-out: "parar"/"sair" (a palavra isolada, não uma frase que só contém
     essas letras) marca o contato como "não receber mais" e confirma pro
     cliente. Nenhum disparo em massa nem campanha volta a mandar pra ele --
     a conversa normal (tirar dúvida, atendimento) continua funcionando. */
  if (direcao === 'recebida' && tipo === 'texto' && /^(parar|sair|cancelar|stop|descadastrar|nao quero mais( receber)?|para de mandar|pare de mandar|remover meu numero)[.!\s]*$/i.test((conteudo ?? '').trim())) {
    await supabase.from('whatsapp_contatos').update({ nao_receber: true }).eq('id', contato.id)
    sendWhatsAppMessage({
      phone,
      message: 'Combinado! Você não vai mais receber mensagens de divulgação por aqui. Se precisar de alguma coisa, pode escrever que eu te ajudo. 🙏',
      creds,
    }).catch(() => null)
    return
  }

  if (direcao === 'recebida') {

    /* Avisa o dono no celular (push): chegou mensagem de cliente.
       tag por contato agrupa avisos da mesma conversa. Só o dono tem
       inscrição, então nunca vai pro cliente. */
    after(enviarPushParaUsuario(supabase, cleanUserId, {
      title: `💬 ${nomeContato}`,
      body: (conteudo ?? tipo).slice(0, 140),
      url: `/whatsapp?contato=${contato.id}`,
      tag: `msg-${contato.id}`,
    }).catch(e => logErro('inbound:push', e, { contatoId: contato.id }, cleanUserId)))

    /* Vigia: reprocessa conversas de tarefa que ficaram pendentes
       (rede de segurança — se algum disparo falhou, se cura aqui) */
    after(varrerConversasPendentes(supabase, cleanUserId).catch(() => null))

    /* DIGEST DIÁRIO NO WHATSAPP DESLIGADO (2026-07-25).
       O dono não quer oportunidade no WhatsApp — o zap é só pra ele
       consultar/comandar. Oportunidade agora vive na Central de
       Oportunidades do app (motor → agente_sugestoes). Não disparamos
       mais o agente proativo aqui. */

    /* Verifica se há conversa automatizada ativa e recente (menos de 48h) para este contato */
    const limiteEstado = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
    const { data: estadosAtivos } = await supabase
      .from('agente_conversa_estado')
      .select('id, tarefa_id, updated_at')
      .eq('contato_id', contato.id)
      /* inclui 'processando': se o cliente responde enquanto o agente ainda
         está gerando a mensagem anterior, a resposta cai na trava/agregação
         do executor em vez de vazar pro atendimento normal */
      .in('status', ['iniciando', 'aguardando', 'processando'])
      .gte('updated_at', limiteEstado)
      .order('updated_at', { ascending: false })
      .limit(1)
    const estadoAtivo = estadosAtivos?.[0] ?? null

    if (tipo === 'audio' || tipo === 'ptt') {
      /* Áudio: nada de pedir pra digitar. Fica na fila de transcrição
         (raw.audio.transcricao_status='pendente'); a Muse do lojista
         ouve pela portinha, devolve a transcrição e responde o cliente.
         O push pro dono já saiu acima. */
    } else if (tipo === 'texto' && conteudo) {
      /* Qualificação automática (3 perguntas) -- roda ANTES do atendimento
         normal de IA. Se tratar a mensagem (disparou, avançou etapa ou
         respondeu "ver mais opções"), a IA não responde por cima. */
      const tratouQualificacao = await processarQualificacao(
        supabase, cleanUserId,
        { id: contato.id, nome: nomeContato, phone, cliente_id: clienteId, campanha_id: campanhaId },
        { conteudo, tipo, timestamp, interactiveId: (payload.interactiveId as string | undefined) ?? null },
        creds,
      ).catch(e => { logErro('inbound:qualificacao', e, { contatoId: contato.id }, cleanUserId); return false })
      if (tratouQualificacao) return

      /* Porteiro: saudação pura ("oi", "bom dia") com ninguém tendo
         respondido ganha resposta curta por regra (sem IA paga), pra
         janela de 24h não fechar. Só age se a loja ligou nas
         configurações; pergunta de preço/estoque ele NÃO responde.
         Se ele respondeu, a IA não responde por cima da saudação. */
      const tratouPorteiro = await processarPorteiro(
        supabase, cleanUserId,
        { id: contato.id, nome: nomeContato, phone },
        { conteudo, tarefaAtiva: !!estadoAtivo },
        creds,
      ).catch(e => { logErro('inbound:porteiro', e, { contatoId: contato.id }, cleanUserId); return false })
      if (tratouPorteiro) return

      if (estadoAtivo) {
        /* Tarefa ativa: chama gerente/executar diretamente para evitar cadeia fire-and-forget */
        after(fetch(`${baseUrl}/api/gerente/executar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.WEBHOOK_SECRET ?? ''}` },
          body: JSON.stringify({
            userId:          cleanUserId,
            tarefaId:        estadoAtivo.tarefa_id,
            contatoId:       contato.id,
            respostaContato: conteudo,
          }),
        }).catch(e => logErro('inbound:gerente-executar', e, { contatoId: contato.id }, cleanUserId)))
      } else {
        /* Atendimento normal: debounce de 3s para agrupar mensagens em sequência */
        after(fetch(`${baseUrl}/api/agentes/dados`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.WEBHOOK_SECRET ?? ''}` },
          body: JSON.stringify({ contatoId: contato.id, userId: cleanUserId }),
        }).catch(e => logErro('inbound:agentes-dados', e, { contatoId: contato.id }, cleanUserId)))

        after(fetch(`${baseUrl}/api/agentes/processar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.WEBHOOK_SECRET ?? ''}` },
          body: JSON.stringify({ contatoId: contato.id, userId: cleanUserId, timestamp }),
        }).catch(e => logErro('inbound:agentes-processar', e, { contatoId: contato.id }, cleanUserId)))
      }
    }
  }
}
