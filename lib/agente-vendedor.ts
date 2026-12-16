/* Agente vendedor do Terny — regras puras (sem IA paga, sem banco).
   Desenho do Moacir (2026-12-16): não é só vigia que avisa; é agente
   que atende e vende. Fica de olho nas conversas novas, transcreve
   áudio, responde o básico, conduz a venda com estoque real no tom
   curto dele — e o que não sabe (reserva separada, estoque físico,
   decisão dele) pergunta ao dono ANTES de responder o cliente.
   Nada é enviado sem regra aprovada por ele.

   Este arquivo é a camada de regra: classifica a última mensagem do
   cliente e decide o que a Muse pode responder sozinha e o que trava
   esperando o dono. Quem pensa e escreve é a Muse do lojista, pela
   portinha; o servidor só entrega a fila e impõe as travas. */

export type TipoAtendimento = 'basico' | 'venda' | 'precisa_dono' | 'encerrado'

export type Classificacao = {
  tipo: TipoAtendimento
  /* true = Muse NÃO responde o cliente antes de perguntar ao dono. */
  precisa_dono: boolean
  motivo: string
  /* Pergunta pronta pro dono, quando precisa_dono. */
  pergunta_pro_dono: string | null
}

/* Regras aprovadas pelo dono que autorizam envio sem perguntar de novo.
   Qualquer outra coisa exige 'dono_aprovou' (ele viu e deu o sim). */
export const REGRAS_ENVIO = [
  'saudacao',            // só saudação pura, resposta curta e natural
  'estoque_confirmado',  // peça/tamanho conferidos no estoque do Terny
  'preco_cadastro',      // preço exatamente como está cadastrado
  'foto_solicitada',     // cliente pediu foto e a foto é da peça real
  'dono_aprovou',        // dono viu o texto/contexto e aprovou
] as const
export type RegraEnvio = (typeof REGRAS_ENVIO)[number]

export function regraEnvioValida(v: unknown): v is RegraEnvio {
  return typeof v === 'string' && (REGRAS_ENVIO as readonly string[]).includes(v)
}

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
}

const SAUDACAO_PURA = /^(oi+|ola|opa|e ai|fala( meu jovem| meu amigo| amigo)?|bom dia|boa tarde|boa noite|tudo bem|tudo bom)([!.?,\s]|tudo bem|tudo bom|beleza)*$/

const PALAVRAS_ENCERRAMENTO = new Set(['blz','beleza','ta','bom','certo','ok','obg','obrigado','obrigada','valeu','fechou','combinado','ate','mais','tchau'])
function ehEncerramento(texto: string): boolean {
  const palavras = texto.replace(/[!?.]/g, '').split(' ').filter(Boolean)
  return palavras.length > 0 && palavras.length <= 4 && palavras.every(w => PALAVRAS_ENCERRAMENTO.has(w))
}

/* Assuntos que são decisão/conhecimento do dono: a Muse não inventa.
   Cada um com o motivo em português simples pra pergunta ao dono. */
const PRECISA_DONO: { padrao: RegExp; motivo: string }[] = [
  { padrao: /\b(reservad|separad|guardad|separou|guardou|reservou|deixou separad|ta separad|esta separad)/, motivo: 'pergunta de reserva/peça separada — só o dono sabe se está separada de verdade' },
  { padrao: /\b(desconto maior|faz por|consegue por|baixa o preco|melhor preco|ultimo preco|faz \d|por \d+\s*(reais|conto)?\s*\?)/, motivo: 'negociação de preço fora do cadastro — desconto é decisão do dono' },
  { padrao: /\b(fiado|crediario|na conta|pago depois|pagar depois|parcela no carne|carne)/, motivo: 'crediário/fiado — crédito é decisão do dono' },
  { padrao: /\b(reclam|defeito|rasgou|descostur|veio errado|trocar|troca|devolver|devolucao|nao serviu|ficou (grande|pequeno|apertado|largo))/, motivo: 'troca/defeito/reclamação — dono decide como resolver' },
  { padrao: /\b(ja paguei|paguei|fiz o pix|mandei o pix|comprovante|transferi)/, motivo: 'cliente diz que já pagou — dono confirma o recebimento antes de liberar' },
  { padrao: /\b(entrega|entregar|frete|manda pra|envia pra|motoboy|correio)/, motivo: 'entrega/frete — prazo e custo o dono confirma' },
  { padrao: /\b(condicional|levar pra provar|provar em casa|leva pra casa)/, motivo: 'condicional — dono decide se libera peça pra provar' },
]

export function classificarMensagem(textoBruto: string | null | undefined): Classificacao {
  const texto = norm(textoBruto ?? '')
  if (!texto) {
    return { tipo: 'venda', precisa_dono: false, motivo: 'mensagem sem texto legível (foto/figurinha) — Muse lê o contexto e conduz', pergunta_pro_dono: null }
  }
  for (const regra of PRECISA_DONO) {
    if (regra.padrao.test(texto)) {
      return {
        tipo: 'precisa_dono',
        precisa_dono: true,
        motivo: regra.motivo,
        pergunta_pro_dono: `Cliente perguntou: "${(textoBruto ?? '').trim()}" — ${regra.motivo}. Como respondo?`,
      }
    }
  }
  if (ehEncerramento(texto)) {
    return { tipo: 'encerrado', precisa_dono: false, motivo: 'cliente encerrou (agradeceu/confirmou) — nada pendente, não chamar de novo', pergunta_pro_dono: null }
  }
  if (SAUDACAO_PURA.test(texto)) {
    return { tipo: 'basico', precisa_dono: false, motivo: 'só saudação — responde curto e natural, sem inventar nada', pergunta_pro_dono: null }
  }
  return {
    tipo: 'venda',
    precisa_dono: false,
    motivo: 'pergunta de venda — Muse conduz com estoque e preço reais do Terny, no tom curto do dono',
    pergunta_pro_dono: null,
  }
}

/* Trava de envio: o que precisa do dono só sai com 'dono_aprovou'.
   Saudação só com regra de saudação; venda com estoque/preço/foto
   conferidos ou dono aprovou. Sem regra válida, não envia. */
export function envioAutorizado(classificacao: Classificacao, regra: unknown): { ok: true; regra: RegraEnvio } | { ok: false; erro: string } {
  if (!regraEnvioValida(regra)) {
    return { ok: false, erro: `Envio sem regra aprovada. Informe regra: ${REGRAS_ENVIO.join(', ')}.` }
  }
  if (classificacao.precisa_dono && regra !== 'dono_aprovou') {
    return { ok: false, erro: `Isso precisa do dono antes de responder o cliente (${classificacao.motivo}). Pergunte a ele e envie com regra 'dono_aprovou'.` }
  }
  if (classificacao.tipo === 'encerrado' && regra !== 'dono_aprovou') {
    return { ok: false, erro: 'Conversa encerrada pelo cliente — não responder de novo sem o dono mandar.' }
  }
  return { ok: true, regra }
}

/* Estado do agente vendedor gravado na própria mensagem (raw), sem
   coluna nova — mesmo desenho do áudio. Serve pra fila não repetir
   aviso: aguardando_dono não avisa de novo; resolvido sai da fila. */
export type EstadoVendedor = 'aguardando_dono' | 'resolvido' | 'ignorado'

export function estadoVendedor(raw: unknown): EstadoVendedor | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const v = (r.agente_vendedor ?? {}) as Record<string, unknown>
  return v.estado === 'aguardando_dono' || v.estado === 'resolvido' || v.estado === 'ignorado'
    ? v.estado : null
}

export function rawComEstadoVendedor(
  raw: unknown, estado: EstadoVendedor, agoraIso: string,
  extra: { pergunta?: string | null; nota?: string | null } = {},
): Record<string, unknown> {
  const r = { ...((raw ?? {}) as Record<string, unknown>) }
  const anterior = ((r.agente_vendedor ?? {}) as Record<string, unknown>)
  r.agente_vendedor = {
    ...anterior,
    estado,
    atualizado_em: agoraIso,
    ...(extra.pergunta !== undefined ? { pergunta_pro_dono: extra.pergunta?.slice(0, 1000) ?? null } : {}),
    ...(extra.nota !== undefined ? { nota: extra.nota?.slice(0, 500) ?? null } : {}),
  }
  return r
}

/* Conversa pendente = última mensagem é do cliente, ninguém da loja
   respondeu depois, e o agente não marcou resolvido/ignorado.
   Saudação já respondida pelo porteiro não é pendente de venda. */
export function conversaPendente(ultima: {
  direcao?: string | null; tipo?: string | null; conteudo?: string | null; raw?: unknown
} | null | undefined): boolean {
  if (!ultima || ultima.direcao !== 'recebida') return false
  const estado = estadoVendedor(ultima.raw)
  if (estado === 'resolvido' || estado === 'ignorado') return false
  return true
}
