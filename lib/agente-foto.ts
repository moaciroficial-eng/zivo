/* Foto de produto pelo agente vendedor — regras puras.
   Regra do Moacir (2026-12-16): NUNCA mandar link pro cliente.
   Só texto curto e a FOTO de verdade da peça, com legenda curta
   (nome/marca, tamanho e preço do cadastro). O servidor busca no
   estoque pelo tamanho pedido e só envia peça com foto na
   biblioteca e estoque naquele tamanho. */

export const MAX_FOTOS_AGENTE = 5
export const PADRAO_FOTOS_AGENTE = 3

export type PedidoFotos = {
  busca: string | null
  tamanho: string | null
  estoqueIds: string[]
  limite: number
}

/* Link em texto do agente é proibido (o cliente recebe foto, não
   URL). Detecta http/https/www e domínio solto tipo loja.com.br/x. */
export function contemLink(texto: string): boolean {
  return /(https?:\/\/|www\.)/i.test(texto)
    || /\b[a-z0-9-]+\.(com|com\.br|net|org|io|app|store|shop)(\/\S*)?/i.test(texto)
}

export function validarPedidoFotos(
  corpo: unknown,
): { ok: true; pedido: PedidoFotos } | { ok: false; erro: string } {
  const c = (corpo ?? {}) as Record<string, unknown>
  const busca = typeof c.busca === 'string' && c.busca.trim() ? c.busca.trim().slice(0, 120) : null
  const tamanho = typeof c.tamanho === 'string' && c.tamanho.trim()
    ? c.tamanho.trim().toUpperCase().slice(0, 10) : null
  const estoqueIds = Array.isArray(c.estoque_ids)
    ? [...new Set(c.estoque_ids.filter((v): v is string => typeof v === 'string' && !!v.trim()).map(v => v.trim()))]
    : []
  if (estoqueIds.length > MAX_FOTOS_AGENTE) {
    return { ok: false, erro: `Máximo de ${MAX_FOTOS_AGENTE} fotos por envio — poucas fotos certas, sem encher o cliente.` }
  }
  if (!busca && estoqueIds.length === 0) {
    return { ok: false, erro: 'Informe busca (ex.: "camiseta Aramis") ou estoque_ids das peças escolhidas.' }
  }
  if (busca && contemLink(busca)) {
    return { ok: false, erro: 'Busca não pode conter link. Descreva a peça (ex.: "camiseta M").' }
  }
  const limiteBruto = typeof c.limite === 'number' ? Math.floor(c.limite) : PADRAO_FOTOS_AGENTE
  const limite = Math.min(MAX_FOTOS_AGENTE, Math.max(1, limiteBruto || PADRAO_FOTOS_AGENTE))
  return { ok: true, pedido: { busca, tamanho, estoqueIds, limite } }
}

export function formatarPrecoLegenda(preco: number | null | undefined): string | null {
  if (preco == null || !Number.isFinite(preco) || preco <= 0) return null
  return preco.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/* Legenda curta da foto: peça, tamanho e preço do cadastro.
   Nunca leva link. Nome longo é cortado pra legenda não virar texto. */
export function legendaFotoProduto(p: {
  nome: string
  marca?: string | null
  cor?: string | null
  tamanho?: string | null
  preco?: number | null
}): string {
  const nome = p.nome.replace(/\s+/g, ' ').trim()
  const nomeCurto = nome.length > 70 ? `${nome.slice(0, 67).trimEnd()}…` : nome
  const partes = [nomeCurto]
  if (p.tamanho) partes.push(`Tam. ${p.tamanho}`)
  const preco = formatarPrecoLegenda(p.preco)
  if (preco) partes.push(preco)
  return partes.join(' · ')
}
