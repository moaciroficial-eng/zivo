import { sendWhatsAppMessage, primeiroNome, type WhatsAppCreds } from '@/lib/whatsapp'
import { ehSaudacaoBasica, decidirPorteiro, montarRespostaPorteiro, PORTEIRO_JANELA_HUMANO_MS } from '@/lib/porteiro'

/* ══════════════════════════════════════════════════════════════
   PORTEIRO DO WHATSAPP — execução (banco + envio)

   Chamado de processarEventoInbound DEPOIS da qualificação e só
   pra mensagem de texto recebida. Responde saudação pura por
   regra (sem IA paga), registra com raw.origem='porteiro' pra o
   dono/Muse verem que foi o porteiro e assumirem o atendimento
   de verdade. Retorna true só se enviou — aí o atendimento de IA
   não responde por cima da mesma saudação.

   Desligado por padrão: só age se loja_config.porteiro_ativo for
   true. Antes da migration a coluna não existe, a consulta falha
   e o porteiro simplesmente não age (nada quebra).
   ══════════════════════════════════════════════════════════════ */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
type ContatoPorteiro = { id: string; nome: string | null; phone: string }

export async function processarPorteiro(
  admin: Admin,
  userId: string,
  contato: ContatoPorteiro,
  msg: { conteudo: string | null; tarefaAtiva?: boolean },
  creds: WhatsAppCreds | undefined,
): Promise<boolean> {
  /* Barato primeiro: nem consulta o banco se não for saudação pura. */
  if (!ehSaudacaoBasica(msg.conteudo)) return false
  if (msg.tarefaAtiva) return false

  const { data: cfg, error: cfgErr } = await admin
    .from('loja_config')
    .select('porteiro_ativo, porteiro_mensagem, horario')
    .eq('user_id', userId)
    .maybeSingle()
  if (cfgErr || cfg?.porteiro_ativo !== true) return false

  /* Dono assumiu a conversa no botão (PR do atendimento manual):
     porteiro fica quieto até devolver pra Muse. */
  const { data: contatoCfg } = await admin
    .from('whatsapp_contatos')
    .select('atendimento_modo')
    .eq('id', contato.id)
    .maybeSingle()
  if (contatoCfg?.atendimento_modo === 'humano') return false

  const desde = new Date(Date.now() - PORTEIRO_JANELA_HUMANO_MS).toISOString()
  const { data: enviadas } = await admin
    .from('whatsapp_mensagens')
    .select('timestamp, raw')
    .eq('contato_id', contato.id)
    .eq('direcao', 'enviada')
    .gte('timestamp', desde)
    .order('timestamp', { ascending: false })
    .limit(20)

  const decisao = decidirPorteiro({
    texto: msg.conteudo,
    ativo: true,
    tarefaAtiva: msg.tarefaAtiva,
    enviadasRecentes: enviadas ?? [],
  })
  if (!decisao.responder) return false

  const texto = montarRespostaPorteiro({
    nome: primeiroNome(contato.nome, ''),
    horario: cfg.horario ?? null,
    mensagemPersonalizada: cfg.porteiro_mensagem ?? null,
  })

  /* Se o envio falhar, retorna false e o fluxo normal (dono/IA)
     segue — cliente não fica pior do que sem o porteiro. */
  const { messageId } = await sendWhatsAppMessage({ phone: contato.phone, message: texto, creds, userId })

  /* Auditoria: origem='porteiro' no raw (mesmo padrão da qualificação).
     Se gravar falhar, ainda retornamos true: a mensagem já foi e
     responder de novo por cima seria pior. */
  const timestamp = new Date().toISOString()
  await admin.from('whatsapp_mensagens').insert({
    user_id: userId, contato_id: contato.id, message_id: messageId ?? null,
    direcao: 'enviada', tipo: 'texto', conteudo: texto, status: 'enviada', timestamp,
    raw: { origem: 'porteiro', motivo: decisao.motivo, saudacao: (msg.conteudo ?? '').slice(0, 80) },
  }).then(() => {}, () => {})
  await admin.from('whatsapp_contatos')
    .update({ ultima_mensagem: texto, ultima_mensagem_at: timestamp })
    .eq('id', contato.id)
    .then(() => {}, () => {})

  return true
}
