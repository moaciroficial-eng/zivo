/* Helpers compartilhados entre as rotas de oferta (salvar, copiar, encaminhar).
   Não importa lib/whatsapp.ts pra poder futuramente reaproveitar em client
   components sem arrastar código de envio -- hoje só é usado no servidor. */

export type PecaOferta = {
  estoque_id: string
  nome: string
  marca: string | null
  foto_url: string
  tamanhos: string[]
  preco_de: number | null
  preco_por: number | null
}

export function fmtPrecoBRL(n: number): string {
  return `R$${n.toFixed(2).replace('.', ',')}`
}

/* Mesma regra da legenda de foto no chat: nunca mostra %, só o valor em R$
   -- "de/por" quando o preço final é menor que o original. */
export function legendaOferta(p: PecaOferta): string {
  const base = [p.nome, p.marca].filter(Boolean).join(' ')
  if (p.preco_por == null) return base
  if (p.preco_de != null && p.preco_por < p.preco_de) {
    return `${base} — de ${fmtPrecoBRL(p.preco_de)} por ${fmtPrecoBRL(p.preco_por)}`
  }
  return `${base} — ${fmtPrecoBRL(p.preco_por)}`
}

/* ══════════════════════════════════════════════════════════════
   IDENTIFICAÇÃO DO PRODUTO POR TRÁS DE UMA FOTO ENVIADA

   Usado tanto pra listar o histórico de fotos de uma conversa (copiar
   oferta antiga) quanto pra identificar a peça citada numa resposta do
   cliente (quadrinho "respondendo a ..."). Dois caminhos:
   1. A foto tem ofertaId -> casa pelo foto_url dentro das pecas da oferta
      (preço de/por exatos, negociados na hora).
   2. Sem ofertaId (foto antiga, de antes desse rastreamento) -> tenta
      casar nome/marca da legenda (formato "Nome Marca — de R$X por R$Y")
      com o estoque atual.
   ══════════════════════════════════════════════════════════════ */

const norm = (s: string) => (s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()

function parseBRL(s: string): number | null {
  const n = Number(s.replace('R$', '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

export function parseLegendaOferta(caption: string | null | undefined): { base: string; de: number | null; por: number | null } {
  if (!caption) return { base: '', de: null, por: null }
  const partes = caption.split(' — ')
  const base = (partes[0] ?? '').trim()
  const precoParte = (partes[1] ?? '').trim()
  if (!precoParte) return { base, de: null, por: null }
  const deEPor = precoParte.match(/^de (R\$[\d.,]+) por (R\$[\d.,]+)$/)
  if (deEPor) return { base, de: parseBRL(deEPor[1]), por: parseBRL(deEPor[2]) }
  const soPreco = precoParte.match(/^(R\$[\d.,]+)$/)
  if (soPreco) return { base, de: null, por: parseBRL(soPreco[1]) }
  return { base, de: null, por: null }
}

export type TamanhoQtd = { tamanho: string | number; qtd: number }
export type EstoqueRow = { id: string; nome: string; marca: string | null; status?: string | null; tamanhos: TamanhoQtd[] | null }

export function acharEstoquePorNome(estoque: EstoqueRow[], base: string): EstoqueRow | null {
  const nb = norm(base)
  if (!nb) return null
  const candidatos = estoque.filter(e => {
    const n = norm(e.nome)
    if (!n || !nb.includes(n)) return false
    if (e.marca && !nb.includes(norm(e.marca))) return false
    return true
  })
  if (candidatos.length === 0) return null
  candidatos.sort((a, b) => norm(b.nome).length - norm(a.nome).length)
  return candidatos[0]
}

export type ImageRaw = { imageUrl?: string; caption?: string | null; ofertaId?: string | null }
export type ProdutoResolvido = {
  encontrado: boolean
  estoque_id?: string
  nome?: string
  marca?: string | null
  tamanhos?: string[]
  preco_de?: number | null
  preco_por?: number | null
}

/* ofertaPorId: ofertas já carregadas (id -> pecas). estoque: tabela inteira do dono. */
export function resolverProdutoDaImagem(
  img: ImageRaw,
  ofertaPorId: Map<string, { id: string; pecas: PecaOferta[] }>,
  estoque: EstoqueRow[],
): ProdutoResolvido {
  if (img.ofertaId) {
    const of = ofertaPorId.get(img.ofertaId)
    const peca = of?.pecas?.find(p => p.foto_url === img.imageUrl)
    if (peca) {
      return {
        encontrado: true, estoque_id: peca.estoque_id, nome: peca.nome, marca: peca.marca,
        tamanhos: peca.tamanhos, preco_de: peca.preco_de, preco_por: peca.preco_por,
      }
    }
  }

  const { base, de, por } = parseLegendaOferta(img.caption)
  const e = acharEstoquePorNome(estoque, base)
  if (!e) return { encontrado: false }

  const tamanhosAtuais = (e.tamanhos ?? []).filter(t => Number(t.qtd) > 0).map(t => String(t.tamanho))
  return {
    encontrado: true, estoque_id: e.id, nome: e.nome, marca: e.marca,
    tamanhos: tamanhosAtuais, preco_de: de, preco_por: por ?? de,
  }
}

/* ══════════════════════════════════════════════════════════════
   BIBLIOTECA DE OFERTAS SALVAS
   Toda oferta enviada já fica salva na tabela `ofertas`; a biblioteca é o
   lugar pra achar/reusar sem entrar na conversa de ninguém. Helpers puros
   (nome automático, busca, resumo de preço, recheck de envio) pra testar
   sem banco.
   ══════════════════════════════════════════════════════════════ */

export function tamanhosDaOferta(pecas: PecaOferta[]): string[] {
  return [...new Set((pecas ?? []).flatMap(p => p.tamanhos ?? []).map(t => String(t).trim()).filter(Boolean))]
}

/* Nome automático editável: "Marcos · M · 12/12". Sem cliente conhecido,
   "Oferta M · 12/12". Data no fuso da loja (America/Sao_Paulo). */
export function nomeAutomaticoOferta(args: {
  clienteNome?: string | null
  pecas: PecaOferta[]
  createdAt?: string | null
}): string {
  const tamanhos = tamanhosDaOferta(args.pecas)
  const partes: string[] = []
  const cliente = args.clienteNome?.trim()
  partes.push(cliente ? cliente.split(/\s+/)[0] : 'Oferta')
  if (tamanhos.length) partes.push(tamanhos.join('/'))
  if (args.createdAt) {
    const d = new Date(args.createdAt)
    if (!Number.isNaN(d.getTime())) {
      partes.push(new Intl.DateTimeFormat('pt-BR', {
        day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo',
      }).format(d))
    }
  }
  return partes.join(' · ')
}

export function resumoPrecosOferta(pecas: PecaOferta[]): {
  totalDe: number; totalPor: number; desconto: number; comPreco: number
} {
  let totalDe = 0, totalPor = 0, comPreco = 0
  for (const p of pecas ?? []) {
    if (p.preco_por == null) continue
    comPreco++
    totalPor += p.preco_por
    totalDe += p.preco_de != null && p.preco_de > p.preco_por ? p.preco_de : p.preco_por
  }
  return { totalDe, totalPor, desconto: Math.max(0, totalDe - totalPor), comPreco }
}

const TAMANHOS_BUSCA = new Set(['pp', 'p', 'm', 'g', 'gg', 'xgg', 'xg', 'u', 'unico'])
const normTamanho = (t: string) => norm(String(t)).replace(/[^a-z0-9]/g, '')

/* Busca da biblioteca: todos os termos precisam casar (nome da oferta,
   cliente original, peça, marca). Termo que é tamanho (M, GG, 42...) casa
   só com tamanho exato da oferta -- senão "m" casaria com qualquer nome. */
export function ofertaCombinaBusca(
  oferta: { nome: string; clienteNome?: string | null; pecas: PecaOferta[] },
  termoBruto: string,
): boolean {
  const termos = norm(termoBruto).split(/\s+/).filter(Boolean)
  if (termos.length === 0) return true
  const tamanhos = tamanhosDaOferta(oferta.pecas).map(normTamanho)
  const texto = norm([
    oferta.nome, oferta.clienteNome ?? '',
    ...(oferta.pecas ?? []).flatMap(p => [p.nome, p.marca ?? '']),
  ].join(' '))
  return termos.every(t => {
    if (TAMANHOS_BUSCA.has(t) || /^\d{2,3}$/.test(t)) return tamanhos.includes(normTamanho(t))
    return texto.includes(t)
  })
}

/* Recheck de estoque na hora de ENVIAR (servidor): peça esgotada/vendida e
   peça cujo tamanho escolhido acabou NÃO são enviadas -- voltam em
   `removidas` pra tela avisar. Tamanho que sobrou é o que fica salvo na
   nova oferta. */
export function filtrarPecasEnviaveis(
  pecas: PecaOferta[],
  estoque: { id: string; tamanhos: TamanhoQtd[] | null; status?: string | null }[],
): { enviaveis: PecaOferta[]; removidas: { nome: string; motivo: 'esgotado' | 'tamanho' }[] } {
  const porId = new Map(estoque.map(e => [e.id, e]))
  const enviaveis: PecaOferta[] = []
  const removidas: { nome: string; motivo: 'esgotado' | 'tamanho' }[] = []
  for (const p of pecas ?? []) {
    const e = porId.get(p.estoque_id)
    const disponiveis = !e || e.status === 'vendido'
      ? []
      : (e.tamanhos ?? []).filter(t => Number(t.qtd) > 0).map(t => String(t.tamanho))
    if (disponiveis.length === 0) { removidas.push({ nome: p.nome, motivo: 'esgotado' }); continue }
    const escolhidos = (p.tamanhos ?? []).map(String)
    if (escolhidos.length === 0) { enviaveis.push({ ...p, tamanhos: disponiveis }); continue }
    const sobraram = escolhidos.filter(t => disponiveis.includes(t))
    if (sobraram.length === 0) { removidas.push({ nome: p.nome, motivo: 'tamanho' }); continue }
    enviaveis.push({ ...p, tamanhos: sobraram })
  }
  return { enviaveis, removidas }
}

/* Valida/limpa peças vindas do navegador antes de salvar (editar oferta).
   Retorna null se qualquer peça estiver malformada. */
export function sanitizarPecasOferta(input: unknown): PecaOferta[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > 50) return null
  const pecas: PecaOferta[] = []
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return null
    const p = raw as Record<string, unknown>
    const preco = (v: unknown): number | null | undefined =>
      v == null ? null : (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
    const de = preco(p.preco_de), por = preco(p.preco_por)
    if (typeof p.estoque_id !== 'string' || !p.estoque_id) return null
    if (typeof p.nome !== 'string' || !p.nome.trim()) return null
    if (typeof p.foto_url !== 'string' || !p.foto_url) return null
    if (!Array.isArray(p.tamanhos) || p.tamanhos.some(t => typeof t !== 'string')) return null
    if (de === undefined || por === undefined) return null
    pecas.push({
      estoque_id: p.estoque_id, nome: p.nome.trim().slice(0, 200),
      marca: typeof p.marca === 'string' && p.marca.trim() ? p.marca.trim().slice(0, 100) : null,
      foto_url: p.foto_url, tamanhos: (p.tamanhos as string[]).map(t => t.trim()).filter(Boolean).slice(0, 20),
      preco_de: de, preco_por: por,
    })
  }
  return pecas
}
