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

export type CategoriaDono =
  | 'reserva' | 'desconto' | 'fechamento_pix' | 'comprovante'
  | 'crediario' | 'troca' | 'pagamento' | 'entrega' | 'condicional'

export type Classificacao = {
  tipo: TipoAtendimento
  /* true = Muse NÃO responde o cliente antes de perguntar ao dono. */
  precisa_dono: boolean
  motivo: string
  /* Pergunta pronta pro dono, quando precisa_dono. */
  pergunta_pro_dono: string | null
  categoria?: CategoriaDono | null
}

/* Regras aprovadas pelo dono que autorizam envio sem perguntar de novo.
   Qualquer outra coisa exige 'dono_aprovou' (ele viu e deu o sim). */
export const REGRAS_ENVIO = [
  'saudacao',            // só saudação pura, resposta curta e natural
  'estoque_confirmado',  // peça/tamanho conferidos no estoque do Terny
  'preco_cadastro',      // preço exatamente como está cadastrado
  'foto_solicitada',     // cliente pediu foto e a foto é da peça real
  'pix_configurado',     // servidor injeta chave+recebedor+valor do rascunho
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
const PRECISA_DONO: { padrao: RegExp; motivo: string; categoria: CategoriaDono }[] = [
  { padrao: /\b(reservad|separad|guardad|separou|guardou|reservou|deixou separad|ta separad|esta separad|separa (essa|esta|a|o|pra|para)|guarda (essa|esta|a|o|pra|para)|reserva (essa|esta|a|o|pra|para))/, motivo: 'reserva/peça separada — só o dono sabe se está separada de verdade', categoria: 'reserva' },
  /* Desconto/valor: qualquer negociação trava e chama o dono ANTES de
     responder. Inclui as frases reais que escapavam da primeira versão. */
  { padrao: /(desconto|faz por|consegue por|consegue (melhorar|baixar|fazer)|melhorar (esse|o) valor|diminuir (esse|o) valor|baixar (o preco|esse valor|um pouco)|baixa o preco|melhor preco|ultimo preco|mais barato|ta caro|esta caro|muito caro|sai por quanto|quanto sai|quanto fica (no pix|a vista)|preco (no pix|a vista)|valor (no pix|a vista)|a vista (sai|fica|faz)|no pix (sai|fica|faz|tem desconto)|faz \d|por \d+\s*(reais|conto)?\s*\?|aceita \d|topa \d|fecha (em|por) \d|fecho (em|por) \d|\d+\s*(eu levo|eu fecho|eu pago|te pago|a vista|no pix)|te pago \d|pago \d+ agora|se fizer \d|se deixar por \d|deixa por \d|arruma um desconto|da um desconto|tem como melhorar|nao faz (mais barato|um preco))/, motivo: 'negociação de preço/desconto — pergunta de valor manda pro dono antes de responder', categoria: 'desconto' },
  /* Fechamento/Pix: cliente quer fechar e pede a chave. Não é a Muse
     digitando chave: só sai pela regra pix_configurado, com o servidor
     injetando chave da configuração + valor exato do rascunho. */
  { padrao: /(manda (a chave|o pix|a chave pix)|passa (a chave|o pix)|quero fechar|vou fechar|fechar (a compra|o pedido)|quero (essa|esta|levar)|vou levar|pode separar|separa pra mim|me passa o pix|qual (a chave|o pix)|chave pix)/, motivo: 'cliente quer fechar/pediu o Pix — fechamento só pela regra pix_configurado, com chave da configuração e valor do rascunho', categoria: 'fechamento_pix' },
  { padrao: /\b(fiado|crediario|na conta|pago depois|pagar depois|parcela no carne|carne)/, motivo: 'crediário/fiado — crédito é decisão do dono', categoria: 'crediario' },
  { padrao: /\b(reclam|defeito|rasgou|descostur|veio errado|trocar|troca|devolver|devolucao|nao serviu|ficou (grande|pequeno|apertado|largo))/, motivo: 'troca/defeito/reclamação — dono decide como resolver', categoria: 'troca' },
  { padrao: /\b(ja paguei|paguei|fiz o pix|mandei o pix|comprovante|transferi|acabei de pagar|pagamento feito)/, motivo: 'cliente diz que já pagou — dono confere se caiu na conta antes de confirmar a venda', categoria: 'pagamento' },
  { padrao: /\b(entrega|entregar|frete|manda pra|envia pra|motoboy|correio)/, motivo: 'entrega/frete — prazo e custo o dono confirma', categoria: 'entrega' },
  { padrao: /\b(condicional|levar pra provar|provar em casa|leva pra casa)/, motivo: 'condicional — dono decide se libera peça pra provar', categoria: 'condicional' },
]

export type OpcoesClassificacao = {
  tipoMensagem?: string | null
  /* true quando a conversa está em fechamento (Pix enviado, rascunho
     aguardando comprovante, cliente disse que pagou): imagem/documento
     sem legenda vira comprovante provável e precisa do dono conferir. */
  contextoFechamento?: boolean
}

export function classificarMensagem(textoBruto: string | null | undefined, opts: OpcoesClassificacao = {}): Classificacao {
  const texto = norm(textoBruto ?? '')
  const ehMidia = opts.tipoMensagem === 'imagem' || opts.tipoMensagem === 'image'
    || opts.tipoMensagem === 'documento' || opts.tipoMensagem === 'document'
  if (ehMidia && opts.contextoFechamento) {
    return {
      tipo: 'precisa_dono', precisa_dono: true, categoria: 'comprovante',
      motivo: 'imagem/documento em contexto de fechamento — provável comprovante; dono confere se o Pix caiu antes de confirmar a venda',
      pergunta_pro_dono: 'Cliente mandou imagem/documento no fechamento (provável comprovante). Confere se o Pix caiu na conta? Só confirmo a venda depois do seu sim.',
    }
  }
  if (!texto) {
    return { tipo: 'venda', precisa_dono: false, categoria: null, motivo: 'mensagem sem texto legível (foto/figurinha) — Muse lê o contexto e conduz', pergunta_pro_dono: null }
  }
  for (const regra of PRECISA_DONO) {
    if (regra.padrao.test(texto)) {
      return {
        tipo: 'precisa_dono',
        precisa_dono: true,
        categoria: regra.categoria,
        motivo: regra.motivo,
        pergunta_pro_dono: `Cliente perguntou: "${(textoBruto ?? '').trim()}" — ${regra.motivo}. Como respondo?`,
      }
    }
  }
  if (ehEncerramento(texto)) {
    return { tipo: 'encerrado', precisa_dono: false, categoria: null, motivo: 'cliente encerrou (agradeceu/confirmou) — nada pendente, não chamar de novo', pergunta_pro_dono: null }
  }
  if (SAUDACAO_PURA.test(texto)) {
    return { tipo: 'basico', precisa_dono: false, categoria: null, motivo: 'só saudação — responde curto e natural, sem inventar nada', pergunta_pro_dono: null }
  }
  return {
    tipo: 'venda',
    precisa_dono: false,
    categoria: null,
    motivo: 'pergunta de venda — Muse conduz com estoque e preço reais do Terny, no tom curto do dono',
    pergunta_pro_dono: null,
  }
}

/* Janela do cliente desde a última resposta da loja: classifica TODAS
   as mensagens dessa janela, não só a última. Se qualquer uma precisa
   do dono (desconto na primeira, "manda foto" depois), trava. Imagem/
   documento na janela com contexto de fechamento = comprovante. */
export function classificarJanelaCliente(
  mensagens: { texto?: string | null; tipo?: string | null }[],
  opts: OpcoesClassificacao = {},
): Classificacao {
  let primeiraVenda: Classificacao | null = null
  for (const m of mensagens) {
    const c = classificarMensagem(m.texto, { tipoMensagem: m.tipo, contextoFechamento: opts.contextoFechamento })
    if (c.precisa_dono) return c
    if (!primeiraVenda && c.tipo === 'venda') primeiraVenda = c
  }
  if (primeiraVenda) return primeiraVenda
  const ultima = mensagens[mensagens.length - 1]
  return classificarMensagem(ultima?.texto, { tipoMensagem: ultima?.tipo, contextoFechamento: opts.contextoFechamento })
}

/* Origem de uma mensagem enviada: 'humano' quando o dono digitou na
   tela (raw.origem='humano' ou, nas antigas, sem origem nenhuma);
   'muse'/'automatico' quando foi agente/porteiro/oferta. */
export function origemMensagem(m: { direcao?: string | null; raw?: unknown }): 'cliente' | 'humano' | 'muse' | 'automatico' {
  if (m.direcao === 'recebida') return 'cliente'
  const raw = (m.raw ?? {}) as Record<string, unknown>
  const origem = typeof raw.origem === 'string' ? raw.origem : null
  if (origem === 'muse') return 'muse'
  if (origem === 'humano') return 'humano'
  if (origem) return 'automatico'
  return 'humano'
}

/* Humano assumiu na prática: mensagem manual do dono nas últimas 12h
   (mesmo sem apertar Assumir) e o cliente respondeu depois — o agente
   para igual. Se o dono devolveu pra Muse depois da mensagem manual,
   a devolução vale e o manual antigo não trava mais. */
export function humanoManualRecente(
  mensagens: { direcao?: string | null; raw?: unknown; timestamp?: string | null }[],
  agoraMs: number,
  devolvidoEm?: string | null,
): boolean {
  const limite = agoraMs - 12 * 60 * 60 * 1000
  const devolvidoMs = devolvidoEm ? new Date(devolvidoEm).getTime() : NaN
  return mensagens.some(m => {
    if (m.direcao !== 'enviada' || origemMensagem(m) !== 'humano') return false
    const t = m.timestamp ? new Date(m.timestamp).getTime() : NaN
    if (!Number.isFinite(t) || t < limite) return false
    if (Number.isFinite(devolvidoMs) && t <= devolvidoMs) return false
    return true
  })
}

/* Trava de envio: o que precisa do dono só sai com 'dono_aprovou'.
   Saudação só com regra de saudação; venda com estoque/preço/foto
   conferidos ou dono aprovou. Sem regra válida, não envia. */
export function envioAutorizado(
  classificacao: Classificacao, regra: unknown,
  opts: { pixRascunhoOk?: boolean; pixDescontoAprovado?: boolean } = {},
): { ok: true; regra: RegraEnvio } | { ok: false; erro: string } {
  if (!regraEnvioValida(regra)) {
    return { ok: false, erro: `Envio sem regra aprovada. Informe regra: ${REGRAS_ENVIO.join(', ')}.` }
  }
  if (regra === 'pix_configurado') {
    /* Fechamento pelo Pix só com rascunho válido conferido no servidor
       (contato, total, sem desconto não aprovado, chave configurada).
       Desconto negociado continua precisando do dono antes. */
    if (!opts.pixRascunhoOk) {
      return { ok: false, erro: "Regra 'pix_configurado' exige rascunho de venda Pix válido desta conversa (servidor injeta chave, recebedor e valor exato)." }
    }
    if (classificacao.categoria === 'desconto' && !opts.pixDescontoAprovado) {
      return { ok: false, erro: `Cliente negociando valor (${classificacao.motivo}). Pergunte ao dono antes; desconto aprovado entra no rascunho com dono_aprovou_desconto.` }
    }
    return { ok: true, regra }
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

/* Foto/mensagem citada: cliente respondeu em cima de uma foto ("essa")
   — a Meta manda raw.context.id = wamid da mensagem citada. A fila
   precisa expor QUAL peça é, pra resposta sair sobre ela sem
   reperguntar (correção do Moacir, 2026-12-17: reperguntar entrega
   que é IA). Foto enviada pelo agente guarda raw.image.estoque_id. */
export type MensagemCitada = {
  message_id_citado: string
  encontrada: boolean
  id: string | null
  direcao: string | null
  tipo: string | null
  conteudo: string | null
  imagem_url: string | null
  estoque_id: string | null
}

export function citacaoDoRaw(raw: unknown): string | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const ctx = (r.context ?? {}) as Record<string, unknown>
  return typeof ctx.id === 'string' && ctx.id ? ctx.id : null
}

export function resolverMensagemCitada(
  raw: unknown,
  historico: { id?: unknown; message_id?: unknown; direcao?: unknown; tipo?: unknown; conteudo?: unknown; raw?: unknown }[],
): MensagemCitada | null {
  const citado = citacaoDoRaw(raw)
  if (!citado) return null
  const m = historico.find(h => h.message_id === citado)
  if (!m) {
    return { message_id_citado: citado, encontrada: false, id: null, direcao: null, tipo: null, conteudo: null, imagem_url: null, estoque_id: null }
  }
  const r = (m.raw ?? {}) as Record<string, unknown>
  const img = (r.image ?? {}) as Record<string, unknown>
  return {
    message_id_citado: citado,
    encontrada: true,
    id: typeof m.id === 'string' ? m.id : null,
    direcao: typeof m.direcao === 'string' ? m.direcao : null,
    tipo: typeof m.tipo === 'string' ? m.tipo : null,
    conteudo: typeof m.conteudo === 'string' ? m.conteudo : null,
    imagem_url: typeof img.imageUrl === 'string' ? img.imageUrl : null,
    estoque_id: typeof img.estoque_id === 'string' ? img.estoque_id : null,
  }
}
