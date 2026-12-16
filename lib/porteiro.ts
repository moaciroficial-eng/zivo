/* ══════════════════════════════════════════════════════════════
   PORTEIRO DO WHATSAPP — regras puras (sem banco, sem envio)

   Quando o cliente manda só uma saudação ("oi", "bom dia",
   "tudo bem?") e ninguém respondeu, o porteiro responde curto e
   natural, por regra e sem custo de IA, pra conversa não ficar no
   vácuo e a janela de 24h da Meta não fechar. Quem atende de
   verdade depois é o dono / a Muse do lojista.

   Trava principal: SÓ saudação pura. Qualquer pergunta junto
   (preço, tamanho, estoque, horário, foto...) NÃO é saudação e o
   porteiro fica quieto — ele nunca inventa preço, estoque nem
   promessa. Na dúvida, não responde.
   ══════════════════════════════════════════════════════════════ */

export const PORTEIRO_COOLDOWN_MS = 12 * 60 * 60 * 1000 // não saúda de novo na mesma conversa por 12h
export const PORTEIRO_JANELA_HUMANO_MS = 12 * 60 * 60 * 1000 // humano assumiu → porteiro para por 12h
export const PORTEIRO_JANELA_LOJA_MS = 2 * 60 * 60 * 1000 // qualquer resposta recente da loja → silêncio

function normalizar(texto: string): string {
  return (texto ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/* Frases que são saudação de verdade. */
const FRASES_SAUDACAO = [
  'bom dia', 'boa tarde', 'boa noite',
  'tudo bem', 'tudo bom', 'como vai', 'como voce esta', 'como vc esta',
  'oi', 'ola', 'opa', 'eai', 'e ai', 'alo', 'hey', 'hello',
]

/* Palavras que podem acompanhar a saudação sem virar pergunta. */
const ACOMPANHANTES = new Set([
  'tudo', 'bem', 'bom', 'como', 'vai', 'voce', 'vc', 'ta', 'esta', 'ai',
  'gente', 'pessoal', 'amigo', 'amiga', 'querido', 'querida', 'moco', 'moca',
  'dia', 'tarde', 'noite', 'boa',
])

/**
 * True só se a mensagem inteira for saudação/básico.
 * "oi", "Bom dia!", "boa tarde, tudo bem?", "oi gente" → true
 * "oi, tem polo M?", "bom dia, quanto custa?", "vocês estão abertos?" → false
 */
export function ehSaudacaoBasica(texto: string | null | undefined): boolean {
  const t = normalizar(texto ?? '')
  if (!t) return false
  const tokens = t.split(' ')
  if (tokens.length > 8) return false

  /* Precisa ter pelo menos uma frase de saudação… */
  const temSaudacao = FRASES_SAUDACAO.some(f =>
    f.includes(' ') ? ` ${t} `.includes(` ${f} `) : tokens.includes(f),
  )
  if (!temSaudacao) return false

  /* …e TODO o resto tem que ser acompanhante. Sobrou qualquer outra
     palavra (preço, tamanho, produto, pergunta), não é só saudação. */
  const vocabulario = new Set<string>(ACOMPANHANTES)
  for (const f of FRASES_SAUDACAO) for (const w of f.split(' ')) vocabulario.add(w)
  return tokens.every(w => vocabulario.has(w))
}

export type MsgEnviadaResumo = { timestamp: string; raw?: unknown }

function origemDe(m: MsgEnviadaResumo): string | null {
  const o = (m.raw as { origem?: string } | null | undefined)?.origem
  return typeof o === 'string' && o ? o : null
}

export type DecisaoPorteiro = { responder: boolean; motivo: string }

/**
 * Decide se o porteiro responde, olhando só regras e o histórico
 * recente de mensagens ENVIADAS da conversa.
 */
export function decidirPorteiro(opts: {
  texto: string | null | undefined
  ativo: boolean
  tarefaAtiva?: boolean
  enviadasRecentes: MsgEnviadaResumo[]
  agoraMs?: number
}): DecisaoPorteiro {
  if (!opts.ativo) return { responder: false, motivo: 'desligado' }
  if (opts.tarefaAtiva) return { responder: false, motivo: 'tarefa-ativa' }
  if (!ehSaudacaoBasica(opts.texto)) return { responder: false, motivo: 'nao-e-saudacao' }

  const agora = opts.agoraMs ?? Date.now()
  const idade = (m: MsgEnviadaResumo) => agora - new Date(m.timestamp).getTime()

  /* Anti-rajada/cooldown: o próprio porteiro já saudou há pouco. */
  if (opts.enviadasRecentes.some(m => origemDe(m) === 'porteiro' && idade(m) < PORTEIRO_COOLDOWN_MS)) {
    return { responder: false, motivo: 'cooldown' }
  }
  /* Humano assumiu: mensagem enviada sem marcador de origem automático
     (mandada na mão, pela tela ou pelo celular) nas últimas 12h. */
  if (opts.enviadasRecentes.some(m => (!origemDe(m) || origemDe(m) === 'humano') && idade(m) < PORTEIRO_JANELA_HUMANO_MS)) {
    return { responder: false, motivo: 'humano-assumiu' }
  }
  /* Loja já respondeu há pouco (IA, qualificação, qualquer origem). */
  if (opts.enviadasRecentes.some(m => idade(m) < PORTEIRO_JANELA_LOJA_MS)) {
    return { responder: false, motivo: 'loja-respondeu-recente' }
  }
  return { responder: true, motivo: 'saudacao' }
}

/* Hora local da loja (Brasil) pra escolher bom dia/tarde/noite. */
export function horaLocalBR(agora: Date = new Date()): number {
  const h = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false,
  }).format(agora)
  return Number(h) % 24
}

export function saudacaoDoPeriodo(hora: number): string {
  if (hora >= 5 && hora < 12) return 'Bom dia'
  if (hora >= 12 && hora < 18) return 'Boa tarde'
  return 'Boa noite'
}

/**
 * Texto da resposta. Curto, natural, sem preço/estoque/promessa.
 * - Mensagem personalizada da loja manda (com {nome} substituído).
 * - De madrugada/noite tardia (22h–7h), se a loja configurou o horário
 *   de funcionamento, ele entra na resposta — só o que está configurado,
 *   nunca inventado. Sem horário configurado, não fala de horário.
 */
export function montarRespostaPorteiro(opts: {
  nome?: string | null
  horario?: string | null
  mensagemPersonalizada?: string | null
  agora?: Date
}): string {
  const nome = (opts.nome ?? '').trim().split(/\s+/)[0] ?? ''
  const personalizada = (opts.mensagemPersonalizada ?? '').trim()
  if (personalizada) {
    return personalizada
      .replace(/\{nome\}/gi, nome)
      .replace(/\s+([!?,.])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 500)
  }

  const hora = horaLocalBR(opts.agora ?? new Date())
  const saudacao = saudacaoDoPeriodo(hora)
  const abertura = nome ? `${saudacao}, ${nome}! Tudo bem?` : `${saudacao}! Tudo bem?`
  const horario = (opts.horario ?? '').trim()
  const foraDeHora = hora >= 22 || hora < 7
  if (foraDeHora && horario) {
    return `${abertura} Nosso horário é ${horario}. Me conta o que você procura que eu já te ajudo por aqui 🙏`
  }
  return `${abertura} Como posso te ajudar?`
}
