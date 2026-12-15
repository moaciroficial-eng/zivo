'use client'

import { useState, useRef, useEffect } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import BarcodeScanner, { type ScanLabelResult } from '@/app/components/BarcodeScanner'
import NfeModal from './NfeModal'
import {
  alertasNovoCrediario, hojeLoja, limiteCrediario, montarParcelasCrediario,
  pagoParcela, saldoCrediario, saldoParcela, scorePagador, totalAReceber as somaAReceber,
  type CrediarioResumo,
} from '@/lib/crediario'
import {
  HistoricoPagamentos, MSG_MIGRATION_PENDENTE, ReceberParcelaForm, ScorePagadorBloco,
  erroMigrationPendente, type PagamentoLivro,
} from '@/app/components/crediario/CrediarioUI'

/* ── Types ─────────────────────────────────────────────────── */

type Produto = { nome: string; qtd: number; tamanho?: string; preco_unitario?: number; desconto?: number; preco_custo?: number; estoque_id?: string }

type Venda = {
  id: string
  user_id: string
  cliente_id: string | null
  cliente_nome: string
  valor: number
  data_venda: string
  forma_pagamento: string | null
  produtos: Produto[]
  caixa_id: string | null
  created_at: string
}

type NotaFiscal = { status: string; numero: string | null; url_danfe: string | null; mensagem: string | null }

type Caixa = {
  id: string
  user_id: string
  data_abertura: string
  troco_inicial: number
  data_fechamento: string | null
  total_vendas: number | null
  resumo_pagamentos: Record<string, number> | null
  valor_esperado: number | null
  valor_contado: number | null
  diferenca: number | null
  observacoes: string | null
  status: 'aberto' | 'fechado'
  created_at: string
}

type ClienteDependente = { id: string; nome: string; relacao: string; genero: 'M' | 'F'; tamanho_camiseta?: string; tamanho_calca?: string; tamanho_tenis?: string }

type ClienteOption = { id: string; nome: string; telefone?: string | null; dependentes?: ClienteDependente[]; saldo_credito?: number | null; observacoes?: string | null }

type TamanhoQtd = { tamanho: string; qtd: number }

type EstoqueItem = {
  id: string
  nome: string
  marca: string | null
  cor: string | null
  codigo_barras: string | null
  codigo_produto: string | null
  preco_venda: number | null
  preco_custo: number | null
  preco_promocional?: number | null
  promocao_valida_until?: string | null
  tamanhos: TamanhoQtd[] | null
}

/* Preço promocional vale sozinho enquanto não passou da validade (sem data = sem prazo) */
function precoEfetivo(item: Pick<EstoqueItem, 'preco_venda' | 'preco_promocional' | 'promocao_valida_until'>): number | null {
  const hoje = new Date().toISOString().slice(0, 10)
  if (item.preco_promocional != null && (!item.promocao_valida_until || item.promocao_valida_until >= hoje)) {
    return item.preco_promocional
  }
  return item.preco_venda
}

type EstoqueFlat = EstoqueItem & { _tamanho: string | null }

// resultado da busca agrupado por produto (modelo) — os tamanhos com
// estoque ficam juntos, escolhidos depois, em vez de repetir a linha
// inteira uma vez por tamanho
type ProdutoAgrupado = EstoqueItem & { _tamanhos: TamanhoQtd[] }

type Filtro = 'hoje' | 'semana' | 'mes' | 'custom'

type FormProduto = {
  estoqueId: string
  nome: string
  tamanho: string
  qtd: string
  precoUnitario: string
  desconto: string
  precoCusto: string
}

type FormState = {
  clienteSearch: string
  clienteId: string
  clienteNome: string
  valor: string
  dataVenda: string
  forma_pagamento: string
  produtos: FormProduto[]
}

type PagSlot = {
  metodo: string
  parcelas: number | null
  valor: string
  recebido: string
}

type Parcela = {
  id: string
  crediario_id: string
  numero: number
  valor: number
  valor_pago?: number | null
  data_vencimento: string
  pago: boolean
  data_pagamento: string | null
}

type CrediarioItem = {
  id: string
  venda_id: string | null
  cliente_id: string | null
  cliente_nome: string
  valor_total: number
  valor_entrada: number
  num_parcelas: number
  status: 'aberto' | 'quitado'
  forma_entrada?: string | null
  created_at: string
  parcelas_crediario: Parcela[]
}

/* ── Constants ──────────────────────────────────────────────── */

const TODAY = hojeLoja() // fuso da loja, não UTC (à noite o UTC já é amanhã)

const METODO_LABEL: Record<string, string> = {
  pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito', crediario: 'Crediário', outros: 'Outros',
}

const METODOS = [
  { value: 'pix',      label: 'Pix' },
  { value: 'dinheiro', label: 'Dinheiro' },
  { value: 'debito',   label: 'Débito' },
  { value: 'credito',  label: 'Crédito' },
]

const PARCELAS_CREDIARIO = [1, 2, 3, 4, 6, 10, 12]

const PARCELAS = [1, 2, 3, 4, 6, 10, 12]

const EMPTY_PRODUTO: FormProduto = { estoqueId: '', nome: '', tamanho: '', qtd: '1', precoUnitario: '', desconto: '0', precoCusto: '' }

const EMPTY: FormState = {
  clienteSearch: '', clienteId: '', clienteNome: '',
  valor: '', dataVenda: TODAY, forma_pagamento: '', produtos: [],
}

const INPUT = 'w-full bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20 [color-scheme:dark]'

/* ── Helpers ────────────────────────────────────────────────── */

function formatDate(d: string) {
  const [y, m, day] = d.slice(0, 10).split('-')
  return `${day}/${m}/${y}`
}

function parseProdutos(raw: unknown): Produto[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw as Produto[]
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (s.startsWith('[') || s.startsWith('{')) {
      try { const p = JSON.parse(s); return Array.isArray(p) ? p as Produto[] : [] } catch { return [] }
    }
    return s.split(';').map(p => {
      const [nome, qtd] = p.split(':')
      return { nome: nome?.trim() ?? p.trim(), qtd: Number(qtd) || 1 }
    }).filter(p => p.nome)
  }
  return []
}

function formatBRL(v: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
}

function labelMetodo(m: string): string {
  if (m === 'pix') return 'Pix'
  if (m === 'dinheiro') return 'Dinheiro'
  if (m === 'debito') return 'Débito'
  if (m === 'crediario') return 'Crediário'
  if (m.startsWith('credito_')) return `Crédito ${m.replace('credito_', '')}`
  return m
}

function origemLeadLabel(o: string): string {
  return o === 'live' ? 'Live' : o === 'campanha' ? 'Campanha' : 'Orgânico'
}

function labelPagamento(fp: string): string {
  if (!fp) return '—'
  if (fp === 'crediario') return 'Crediário'
  if (fp.includes('+')) {
    return fp.split('+').map(p => {
      const [m, amount] = p.split(':')
      return `${labelMetodo(m)}${amount ? ` ${formatBRL(parseFloat(amount))}` : ''}`
    }).join(' + ')
  }
  return labelMetodo(fp)
}

function emptySlot(): PagSlot { return { metodo: '', parcelas: null, valor: '', recebido: '' } }

function fpToSlots(fp: string): { slots: PagSlot[]; hibrido: boolean } {
  if (!fp) return { slots: [emptySlot()], hibrido: false }
  if (fp.includes('+')) {
    const slots: PagSlot[] = fp.split('+').map(p => {
      const [method, amount] = p.split(':')
      let metodo = method; let parcelas: number | null = null
      if (method.startsWith('credito_')) { metodo = 'credito'; parcelas = parseInt(method.replace('credito_', '').replace('x', '')) || null }
      return { metodo, parcelas, valor: amount || '', recebido: '' }
    })
    return { slots, hibrido: true }
  }
  let metodo = fp; let parcelas: number | null = null
  if (fp.startsWith('credito_')) { metodo = 'credito'; parcelas = parseInt(fp.replace('credito_', '').replace('x', '')) || null }
  return { slots: [{ metodo, parcelas, valor: '', recebido: '' }], hibrido: false }
}

/* ── Busca inteligente de produto (sem acento, tolerante a erro de digitação) ── */

function normBusca(s: string): string {
  return (s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

// distância de edição (Levenshtein) com teto — pra tolerar 1-2 letras erradas
function levDist(a: string, b: string): number {
  const m = a.length, n = b.length
  if (Math.abs(m - n) > 2) return 3
  const dp = new Array(n + 1)
  for (let j = 0; j <= n; j++) dp[j] = j
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]; dp[0] = i
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j]
      dp[j] = a[i - 1] === b[j - 1] ? prev : Math.min(prev, dp[j], dp[j - 1]) + 1
      prev = tmp
    }
  }
  return dp[n]
}

// pontua um termo digitado contra as palavras de um produto (0 = não casa)
function pontuaToken(token: string, palavras: string[], haystack: string): number {
  if (haystack.includes(token)) {
    return palavras.some(w => w.startsWith(token)) ? 100 : 72   // palavra começa com o termo vale mais
  }
  const tol = token.length <= 4 ? 1 : 2   // termo curto tolera 1 erro; longo, 2
  let best = 0
  for (const w of palavras) {
    if (Math.abs(w.length - token.length) > tol) {
      // ainda tenta casar o termo contra o começo da palavra (prefixo com erro)
      if (w.length > token.length) {
        const d = levDist(token, w.slice(0, token.length))
        if (d <= tol) best = Math.max(best, 48 - d * 12)
      }
      continue
    }
    const d = levDist(token, w)
    if (d <= tol) best = Math.max(best, 60 - d * 12)
  }
  return best
}

// quantas palavras iniciais dois nomes têm em comum (usado só pra saber o
// que destacar quando dois produtos da busca são muito parecidos)
function prefixoComumPalavras(a: string, b: string): number {
  const wa = normBusca(a).split(' ').filter(Boolean)
  const wb = normBusca(b).split(' ').filter(Boolean)
  let i = 0
  while (i < wa.length && i < wb.length && wa[i] === wb[i]) i++
  return i
}

// maior nº de palavras iniciais que `nome` compartilha com QUALQUER outro
// nome da lista visível — se for >= 2, a diferença real está mais pro fim
// do nome (ex.: "camiseta friso verde claro" vs "...verde escuro") e vale
// negritar o resto pra não depender de ler o nome inteiro truncado.
function palavrasComunsComVizinho(nome: string, outros: string[]): number {
  let max = 0
  for (const o of outros) {
    if (o === nome) continue
    max = Math.max(max, prefixoComumPalavras(nome, o))
  }
  return max
}

// chave normalizada de produto ignorando tamanho/código (mesma lógica do
// motor de oportunidades, duplicada aqui -- client component não pode
// importar lib/inteligencia/oportunidades, que arrasta o SDK da Anthropic
// pro bundle do navegador) -- junta linhas que o import separou por
// tamanho (ex.: fornecedor que cadastra uma linha por tamanho)
function chaveProd(nome: string): string {
  return String(nome || '').toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(pp|p|m|g|gg|xg|xgg|xggg|u|un|\d{1,3})\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

// maior prefixo (em caracteres) comum a todos os códigos de um grupo -- usado
// quando o import criou uma referência por tamanho (ex.: CS.12.0591735-M,
// CS.12.0591735-G) pra mostrar só a referência base do modelo
function prefixoComumChars(strs: string[]): string {
  if (!strs.length) return ''
  let prefix = strs[0]
  for (const s of strs.slice(1)) {
    let i = 0
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i++
    prefix = prefix.slice(0, i)
  }
  return prefix.replace(/[\s\-._/]+$/, '')
}

// nomes de cor em inglês/termo técnico de catálogo -> termo comum em
// português; só traduz o que a gente sabe de verdade (evita chute errado —
// nome desconhecido aparece como veio do cadastro)
const CORES_PT: Record<string, string> = {
  agave: 'verde agave',
  bordeaux: 'bordô',
  bordo: 'bordô',
  'off white': 'branco',
  offwhite: 'branco',
  navy: 'azul-marinho',
  grey: 'cinza',
  gray: 'cinza',
  black: 'preto',
  white: 'branco',
  mustard: 'mostarda',
  wine: 'vinho',
  denim: 'jeans',
}
function corEmPortugues(cor: string | null): string | null {
  if (!cor) return null
  return CORES_PT[normBusca(cor)] ?? cor
}

/* ── Icons ──────────────────────────────────────────────────── */

const IconPlus = () => <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
const IconEdit = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
const IconTrash = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6M9 6V4h6v2"/></svg>
const IconX = ({ size = 18 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
const IconCheck = ({ size = 14 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 18 4 13"/></svg>
const IconReceipt = ({ size = 15 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8M8 11h8M8 15h5"/></svg>
const IconWhats = ({ size = 15 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm5.8 14.09c-.24.68-1.42 1.32-1.95 1.37-.5.05-.98.24-3.3-.69-2.78-1.1-4.55-3.95-4.69-4.14-.14-.19-1.13-1.5-1.13-2.86 0-1.36.71-2.03.96-2.31.25-.28.55-.35.73-.35.18 0 .37 0 .53.01.17.01.4-.06.62.48.24.57.81 1.96.88 2.1.07.14.12.3.02.49-.09.19-.14.3-.28.46-.14.16-.29.37-.42.49-.14.14-.28.29-.12.57.16.28.71 1.17 1.53 1.9 1.05.94 1.94 1.23 2.22 1.37.28.14.44.12.6-.07.17-.19.69-.8.87-1.08.18-.28.37-.23.62-.14.25.09 1.6.76 1.87.9.28.14.46.21.53.33.07.12.07.68-.17 1.36Z"/></svg>
const IconFileText = ({ size = 15 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
const IconSearch = () => <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
const IconUser = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
const IconPackage = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
const IconUpload = () => <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
const IconArrowLeft = () => <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/></svg>

/* Payment method icons */
const IconZap = ({ size = 28 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
const IconBanknote = ({ size = 28 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>
const IconCard = ({ size = 28 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
const IconCalendarClock = ({ size = 28 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/><path d="M16 2v4M8 2v4M3 10h5"/><circle cx="18" cy="18" r="4"/><path d="M18 16v2l1 1"/></svg>

function MetodoIcon({ value }: { value: string }) {
  if (value === 'pix') return <IconZap />
  if (value === 'dinheiro') return <IconBanknote />
  if (value === 'crediario') return <IconCalendarClock />
  return <IconCard />
}

/* ── Small components ───────────────────────────────────────── */

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-zinc-300">{label}</label>
      {children}
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
      <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">{label}</p>
      <p className="text-2xl font-bold mt-1">{value}</p>
    </div>
  )
}

/* ── Main component ─────────────────────────────────────────── */

/* ── Modal de Troca ──────────────────────────────────────────── */
function buscarProdutosTroca(estoqueItems: EstoqueItem[], q: string, somenteComEstoque: boolean): EstoqueFlat[] {
  if (q.trim().length < 1) return []
  const tokens = normBusca(q).split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const ranked = estoqueItems.map(e => {
    const haystack = normBusca([e.nome, e.marca, e.cor].filter(Boolean).join(' '))
    const palavras = haystack.split(/\s+/).filter(Boolean)
    let score = 0
    for (const t of tokens) { const s = pontuaToken(t, palavras, haystack); if (s === 0) return null; score += s }
    if (normBusca(e.nome).startsWith(tokens[0])) score += 40
    return { e, score }
  }).filter((x): x is { e: EstoqueItem; score: number } => x != null)
    .sort((a, b) => b.score - a.score).slice(0, 10)
  const result: EstoqueFlat[] = []
  for (const { e } of ranked) {
    const sizes = (e.tamanhos ?? []).filter(t => somenteComEstoque ? t.qtd > 0 : true)
    if (sizes.length <= 1) result.push({ ...e, _tamanho: sizes[0]?.tamanho != null ? String(sizes[0].tamanho) : null })
    else for (const t of sizes) result.push({ ...e, _tamanho: String(t.tamanho) })
  }
  return result.slice(0, 14)
}

function TrocaModal({ estoqueItems, fotoMap, clientes, saving, onClose, onConfirmar }: {
  estoqueItems: EstoqueItem[]
  fotoMap: Record<string, string>
  clientes: ClienteOption[]
  saving: boolean
  onClose: () => void
  onConfirmar: (dados: { voltam: EstoqueFlat[]; saem: EstoqueFlat[]; clienteId: string | null; clienteNome: string; formaPagamento: string; diferenca: number }) => void
}) {
  const [voltam, setVoltam] = useState<EstoqueFlat[]>([])
  const [saem, setSaem] = useState<EstoqueFlat[]>([])
  const [buscaVolta, setBuscaVolta] = useState('')
  const [buscaSai, setBuscaSai] = useState('')
  const [clienteId, setClienteId] = useState<string | null>(null)
  const [clienteNome, setClienteNome] = useState('')
  const [clienteBusca, setClienteBusca] = useState('')
  const [clienteDrop, setClienteDrop] = useState(false)
  const [forma, setForma] = useState('pix')

  const somaVolta = voltam.reduce((s, i) => s + (i.preco_venda ?? 0), 0)
  const somaSai = saem.reduce((s, i) => s + (i.preco_venda ?? 0), 0)
  const diferenca = somaSai - somaVolta

  const resVolta = buscarProdutosTroca(estoqueItems, buscaVolta, false)
  const resSai = buscarProdutosTroca(estoqueItems, buscaSai, true)
  const clientesFiltrados = clienteBusca.trim()
    ? clientes.filter(c => normBusca(c.nome).includes(normBusca(clienteBusca))).slice(0, 6)
    : []

  const podeConfirmar = voltam.length > 0 && saem.length > 0 && !saving
    && !(diferenca < -0.001 && !clienteId)   // loja deve → precisa de cliente pra dar crédito

  function Coluna({ titulo, cor, lista, setLista, busca, setBusca, resultados, comEstoque }: {
    titulo: string; cor: string
    lista: EstoqueFlat[]; setLista: (f: (l: EstoqueFlat[]) => EstoqueFlat[]) => void
    busca: string; setBusca: (v: string) => void; resultados: EstoqueFlat[]; comEstoque: boolean
  }) {
    return (
      <div className="flex-1 min-w-0 flex flex-col gap-2">
        <p className={`text-xs font-semibold uppercase tracking-wider ${cor}`}>{titulo}</p>
        <div className="relative">
          <input
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder="Buscar produto (nome, marca, tam)..."
            className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm placeholder-zinc-500 outline-none focus:border-[#C79A54] [color-scheme:dark]"
          />
          {busca.trim() && resultados.length > 0 && (
            <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-zinc-800 border border-zinc-700 rounded-lg shadow-xl max-h-56 overflow-y-auto">
              {resultados.map(item => (
                <button
                  key={item.id + (item._tamanho ?? '')}
                  onClick={() => { setLista(l => [...l, item]); setBusca('') }}
                  className="w-full text-left px-3 py-2 text-sm hover:bg-[#C79A54]/20 transition flex items-center gap-2"
                >
                  <div className="w-7 h-7 rounded bg-zinc-900 border border-zinc-700 overflow-hidden shrink-0">
                    {fotoMap[item.id] && <img src={fotoMap[item.id]} alt="" className="w-full h-full object-cover" />}
                  </div>
                  <span className="flex-1 min-w-0 truncate">{item.nome}{item.marca ? ` (${item.marca})` : ''}</span>
                  {item._tamanho && <span className="px-1.5 py-0.5 bg-[#C79A54]/25 text-[#E0B36A] rounded text-xs font-semibold shrink-0">{item._tamanho}</span>}
                  <span className="text-emerald-400 text-xs shrink-0">{formatBRL(item.preco_venda ?? 0)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          {lista.length === 0 && <p className="text-xs text-zinc-600 py-2">Nenhum produto {comEstoque ? 'saindo' : 'voltando'} ainda.</p>}
          {lista.map((it, i) => (
            <div key={i} className="flex items-center gap-2 bg-zinc-800/60 rounded-lg px-2.5 py-2 text-sm">
              <span className="flex-1 min-w-0 truncate">{it.nome}{it._tamanho ? ` ${it._tamanho}` : ''}</span>
              <span className="text-emerald-400 text-xs shrink-0">{formatBRL(it.preco_venda ?? 0)}</span>
              <button onClick={() => setLista(l => l.filter((_, ix) => ix !== i))} className="text-zinc-500 hover:text-red-400 shrink-0"><IconX size={14} /></button>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
      <div className="bg-zinc-900 border border-zinc-800 sm:rounded-2xl w-full max-w-2xl my-0 sm:my-8 shadow-2xl">
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-lg">Troca de produto</h2>
            <p className="text-xs text-zinc-500 mt-0.5">O que volta entra no estoque; o que sai baixa — no tamanho certo.</p>
          </div>
          <button onClick={onClose} className="p-1 text-zinc-500 hover:text-white rounded transition cursor-pointer"><IconX size={18} /></button>
        </div>

        <div className="p-5 flex flex-col gap-5">
          {/* Cliente (opcional) */}
          <div className="relative">
            <label className="text-xs font-medium text-zinc-400 mb-1 block">Cliente (opcional — obrigatório se a loja ficar devendo)</label>
            <input
              value={clienteNome || clienteBusca}
              onChange={e => { setClienteBusca(e.target.value); setClienteNome(''); setClienteId(null); setClienteDrop(true) }}
              onFocus={() => setClienteDrop(true)}
              placeholder="Buscar cliente..."
              className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm placeholder-zinc-500 outline-none focus:border-[#C79A54] [color-scheme:dark]"
            />
            {clienteDrop && clientesFiltrados.length > 0 && (
              <div className="absolute z-30 top-full left-0 right-0 mt-1 bg-zinc-800 border border-zinc-700 rounded-lg shadow-xl max-h-40 overflow-y-auto">
                {clientesFiltrados.map(c => (
                  <button key={c.id} onClick={() => { setClienteId(c.id); setClienteNome(c.nome); setClienteBusca(''); setClienteDrop(false) }}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-[#C79A54]/20 transition truncate">{c.nome}</button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-5">
            <Coluna titulo="↩️ Volta pro estoque" cor="text-emerald-400" lista={voltam} setLista={setVoltam} busca={buscaVolta} setBusca={setBuscaVolta} resultados={resVolta} comEstoque={false} />
            <Coluna titulo="🛍️ Sai do estoque (novo)" cor="text-[#E0B36A]" lista={saem} setLista={setSaem} busca={buscaSai} setBusca={setBuscaSai} resultados={resSai} comEstoque={true} />
          </div>

          {/* Diferença */}
          <div className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-zinc-400">Volta {formatBRL(somaVolta)} · Sai {formatBRL(somaSai)}</span>
              <span className={`font-bold ${diferenca > 0.001 ? 'text-emerald-400' : diferenca < -0.001 ? 'text-amber-400' : 'text-zinc-300'}`}>
                {diferenca > 0.001 ? `Cliente paga ${formatBRL(diferenca)}`
                  : diferenca < -0.001 ? `Loja deve ${formatBRL(Math.abs(diferenca))}`
                  : 'Sem diferença'}
              </span>
            </div>
            {diferenca > 0.001 && (
              <div className="flex gap-2 mt-3">
                {['pix', 'dinheiro', 'debito', 'credito'].map(m => (
                  <button key={m} onClick={() => setForma(m)}
                    className={`flex-1 text-xs font-medium rounded-lg py-2 border transition capitalize ${forma === m ? 'bg-[#C79A54] border-[#C79A54] text-[#16151A]' : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-[#16151A]'}`}>
                    {m === 'pix' ? 'Pix' : m}
                  </button>
                ))}
              </div>
            )}
            {diferenca < -0.001 && (
              <p className="text-xs text-amber-500/80 mt-2">A diferença vira crédito (haver) do cliente pra usar numa próxima compra.</p>
            )}
          </div>

          <div className="flex gap-3">
            <button onClick={onClose} className="text-sm text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg px-4 py-2.5 transition cursor-pointer">Cancelar</button>
            <button
              onClick={() => onConfirmar({ voltam, saem, clienteId, clienteNome, formaPagamento: forma, diferenca })}
              disabled={!podeConfirmar}
              className="flex-1 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg py-2.5 transition cursor-pointer"
            >
              {saving ? 'Registrando...' : 'Confirmar troca'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function VendasClient({
  user,
  initialVendas,
  clientes: clientesProp,
  estoqueItems,
  caixaAtual,
  historicoCaixas,
  initialCrediarios,
  marcaPorCliente = {},
  origemLeadPorCliente = {},
  fotoMap = {},
  modo = 'dono',
  fiscalAtivo = false,
  notasFiscais = {},
  initialPagamentosCrediario = [],
  entradaFormaPorVenda = {},
}: {
  user: { id: string; email: string }
  initialVendas: Venda[]
  clientes: ClienteOption[]
  estoqueItems: EstoqueItem[]
  caixaAtual: Caixa | null
  historicoCaixas: Caixa[]
  initialCrediarios: CrediarioItem[]
  initialPagamentosCrediario?: PagamentoLivro[]
  entradaFormaPorVenda?: Record<string, string>
  marcaPorCliente?: Record<string, string>
  origemLeadPorCliente?: Record<string, string>
  fotoMap?: Record<string, string>
  modo?: 'dono' | 'funcionaria'
  fiscalAtivo?: boolean
  notasFiscais?: Record<string, NotaFiscal>
}) {
  const supabase = createClient()
  // Modo funcionária: desconto máximo permitido numa venda
  const descontoMaxPct = modo === 'funcionaria' ? 60 : 100
  const [vendas, setVendas] = useState(initialVendas)
  const [clientes, setClientes] = useState(clientesProp)
  /* Cadastro rápido de cliente na venda */
  const [cadastrandoCli, setCadastrandoCli] = useState(false)
  const [novoCliNome, setNovoCliNome] = useState('')
  const [novoCliTel, setNovoCliTel] = useState('')
  const [salvandoCli, setSalvandoCli] = useState(false)
  /* Remover crediário */
  const [confirmDelCr, setConfirmDelCr] = useState<string | null>(null)
  const [deletingCr, setDeletingCr] = useState<string | null>(null)
  /* Cadastro rápido de produto no estoque */
  const [cadastrandoProd, setCadastrandoProd] = useState(false)
  const [prodNome, setProdNome] = useState('')
  const [prodMarca, setProdMarca] = useState('')
  const [prodCategoria, setProdCategoria] = useState('')
  const [prodPrecoVenda, setProdPrecoVenda] = useState('')
  const [prodPrecoCusto, setProdPrecoCusto] = useState('')
  const [prodTamanho, setProdTamanho] = useState('')
  const [prodQtd, setProdQtd] = useState('1')
  const [salvandoProd, setSalvandoProd] = useState(false)
  /* Fiscal (cupom NFC-e) */
  const [notas, setNotas] = useState<Record<string, NotaFiscal>>(notasFiscais)
  const [emitindoCupom, setEmitindoCupom] = useState<string | null>(null)
  const [confirmCancelCupom, setConfirmCancelCupom] = useState<string | null>(null)
  const [cancelandoCupom, setCancelandoCupom] = useState<string | null>(null)
  const [cupomResult, setCupomResult] = useState<{ ok: boolean; titulo: string; msg: string; url?: string | null } | null>(null)
  const [nfeVenda, setNfeVenda] = useState<Venda | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [showTroca, setShowTroca] = useState(false)
  const [editing, setEditing] = useState<Venda | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const [search, setSearch] = useState('')
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null)
  const [clienteDropdown, setClienteDropdown] = useState(false)
  const [productSearch, setProductSearch] = useState('')
  const [productDropdown, setProductDropdown] = useState(false)
  const [showScanner, setShowScanner] = useState(false)
  const [showPayment, setShowPayment] = useState(false)
  const [pagSlots, setPagSlots] = useState<PagSlot[]>([emptySlot()])
  const [isHibrido, setIsHibrido] = useState(false)
  const [isPresente, setIsPresente] = useState(false)
  const [agradecer, setAgradecer] = useState(true)  // manda msg de agradecimento ao fechar
  const [emitirCupomNaVenda, setEmitirCupomNaVenda] = useState(fiscalAtivo)  // emite NFC-e ao fechar a venda
  const [cpfNota, setCpfNota] = useState('')  // CPF do cliente no cupom (opcional)
  const [tipoPresente, setTipoPresente] = useState('')
  const [obsPresente, setObsPresente] = useState('')
  const [presenteTamanho, setPresenteTamanho] = useState('')
  const dropdownRef = useRef<HTMLDivElement>(null)
  const csvInput = useRef<HTMLInputElement>(null)
  const productSearchRef = useRef<HTMLInputElement>(null)
  const [filtro, setFiltro] = useState<Filtro>('mes')
  const [soViaTerny, setSoViaTerny] = useState(false)
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [caixa, setCaixa] = useState<Caixa | null>(caixaAtual)
  const [historicoList, setHistoricoList] = useState<Caixa[]>(historicoCaixas)
  const [showFecharCaixa, setShowFecharCaixa] = useState(false)
  const [valorContado, setValorContado] = useState('')
  const [caixaLoading, setCaixaLoading] = useState(false)
  const [showHistorico, setShowHistorico] = useState(false)
  const [descontoVendaTipo, setDescontoVendaTipo] = useState<'%' | 'R$'>('%')
  const [descontoVendaValor, setDescontoVendaValor] = useState('')
  const [crediarios, setCrediarios] = useState<CrediarioItem[]>(initialCrediarios)
  const [showCrediarioSection, setShowCrediarioSection] = useState(false)
  const [crEntrada, setCrEntrada] = useState('')
  const [crFormaEntrada, setCrFormaEntrada] = useState('pix')
  const [crParcelas, setCrParcelas] = useState<number | null>(null)
  const [crDataPrimeira, setCrDataPrimeira] = useState('')
  const [pagamentosCrediario, setPagamentosCrediario] = useState<PagamentoLivro[]>(initialPagamentosCrediario)
  /* Histórico completo do cliente selecionado (inclui quitados) pro
     score/limite na hora de vender no crediário */
  const [scoreCliente, setScoreCliente] = useState<{
    clienteId: string
    crediarios: CrediarioResumo[]
    limiteManual: number | null
  } | null>(null)
  /* HAVER (crédito do cliente): sobra do troco que fica guardada,
     e uso desse saldo numa compra seguinte */
  const [saldosHaver, setSaldosHaver] = useState<Record<string, number>>(
    Object.fromEntries((clientes ?? []).map(c => [c.id, Number(c.saldo_credito) || 0]))
  )
  const [trocoEmHaver, setTrocoEmHaver] = useState(false)
  const [usarHaver, setUsarHaver] = useState('')
  /* Observação do cliente capturada na hora da venda (1 linha). É o
     combustível da inteligência — o Terny lê isso pra pensar como o dono. */
  const [obsCliente, setObsCliente] = useState('')
  const [obsOverrides, setObsOverrides] = useState<Record<string, string>>({})
  const [pagandoParcela, setPagandoParcela] = useState<{ crediarioId: string; parcelaId: string } | null>(null)
  const [clienteDependentes, setClienteDependentes] = useState<ClienteDependente[]>([])
  const [selectedDepId, setSelectedDepId] = useState<string>('')

  /* ── Cliente autocomplete ── */

  /* Busca sem acento/caixa, por nome ou telefone (só dígitos) */
  const clientesFiltrados = form.clienteSearch.trim().length >= 1
    ? clientes.filter(c => {
        const termo = normBusca(form.clienteSearch)
        const digitos = form.clienteSearch.replace(/\D/g, '')
        return normBusca(c.nome).includes(termo)
          || (digitos.length >= 4 && (c.telefone ?? '').replace(/\D/g, '').includes(digitos))
      }).slice(0, 7)
    : []

  function selectCliente(c: ClienteOption) {
    setForm(f => ({ ...f, clienteSearch: c.nome, clienteId: c.id, clienteNome: c.nome }))
    setClienteDropdown(false)
    setClienteDependentes(c.dependentes ?? [])
    setSelectedDepId('')
    setObsCliente(obsOverrides[c.id] ?? c.observacoes ?? '')
    carregarScoreCliente(c.id)
  }

  /* Crediários do cliente (abertos e quitados) + limite manual, pro
     score aparecer antes de liberar fiado. Limite manual vem em
     consulta separada: antes da migration a coluna não existe e o
     erro é ignorado (vale a sugestão pelo comportamento). */
  async function carregarScoreCliente(clienteId: string) {
    const [{ data: crs }, limiteRes] = await Promise.all([
      supabase.from('crediario').select('*, parcelas_crediario(*)')
        .eq('user_id', user.id).eq('cliente_id', clienteId)
        .order('created_at', { ascending: false }),
      supabase.from('clientes').select('limite_crediario')
        .eq('id', clienteId).eq('user_id', user.id).maybeSingle(),
    ])
    setScoreCliente({
      clienteId,
      crediarios: (crs ?? []) as CrediarioResumo[],
      limiteManual: limiteRes.error ? null : (limiteRes.data?.limite_crediario ?? null),
    })
  }

  /* Abre o cadastro rápido com o nome que já foi digitado */
  function abrirCadastroCliente() {
    setNovoCliNome(form.clienteSearch.trim())
    setNovoCliTel('')
    setClienteDropdown(false)
    setCadastrandoCli(true)
  }

  /* Cadastra o cliente na hora (salva em clientes) e já seleciona na venda */
  async function cadastrarClienteRapido() {
    const nome = novoCliNome.trim()
    if (!nome) { showToast('Informe o nome do cliente.', 'error'); return }
    setSalvandoCli(true)
    const tel = novoCliTel.replace(/\D/g, '')
    /* Não duplicar: se já existe cadastro com esse telefone (ou mesmo nome
       exato, sem acento/caixa), usa o existente em vez de criar outro. */
    const existente = clientes.find(c =>
      (tel.length >= 8 && (c.telefone ?? '').replace(/\D/g, '').endsWith(tel.slice(-8)))
      || normBusca(c.nome) === normBusca(nome))
    if (existente) {
      setSalvandoCli(false)
      selectCliente(existente)
      setCadastrandoCli(false)
      showToast('Esse cliente já tinha cadastro — usei o existente.')
      return
    }
    /* select só com colunas básicas: pedir coluna de migration não aplicada
       fazia o insert criar o cliente e a leitura falhar (duplicava no retry) */
    const { data, error } = await supabase
      .from('clientes')
      .insert({ user_id: user.id, nome, telefone: tel || null })
      .select('id, nome, telefone, observacoes')
      .single()
    setSalvandoCli(false)
    if (error || !data) { showToast(error?.message ?? 'Erro ao cadastrar cliente.', 'error'); return }
    setClientes(cs => [data as ClienteOption, ...cs])
    selectCliente(data as ClienteOption)
    setCadastrandoCli(false)
    showToast('Cliente cadastrado!')
  }

  /* Salva a observação do cliente (na venda). Aceita o texto explícito
     (o chip passa o valor novo, sem esperar o estado atualizar). Guarda
     um override local pra não reler o valor velho do prop na sessão. */
  async function salvarObsCliente(texto?: string) {
    const id = form.clienteId
    if (!id) return
    const nota = (typeof texto === 'string' ? texto : obsCliente).trim()
    const atual = (obsOverrides[id] ?? clientes.find(c => c.id === id)?.observacoes ?? '').trim()
    if (nota === atual) return
    await supabase.from('clientes').update({ observacoes: nota || null }).eq('id', id)
    setObsOverrides(m => ({ ...m, [id]: nota }))
  }

  function handleClienteInput(val: string) {
    setForm(f => ({ ...f, clienteSearch: val, clienteId: '', clienteNome: val }))
    setClienteDropdown(true)
    setClienteDependentes([])
    setSelectedDepId('')
  }

  /* ── Produtos ── */

  function removeProduto(i: number) {
    setForm(f => ({ ...f, produtos: f.produtos.filter((_, idx) => idx !== i) }))
  }

  function setProdutoField(i: number, key: keyof FormProduto, val: string) {
    setForm(f => ({ ...f, produtos: f.produtos.map((p, idx) => idx === i ? { ...p, [key]: val } : p) }))
  }

  function addFromSearch(item: EstoqueFlat) {
    const preco = precoEfetivo(item) != null ? String(precoEfetivo(item)) : ''
    const custo = item.preco_custo != null ? String(item.preco_custo) : ''
    const tamanhoStr = item._tamanho ? ` ${item._tamanho}` : ''
    const nome = item.nome + tamanhoStr + (item.marca ? ` (${item.marca})` : '')
    setForm(f => ({
      ...f,
      produtos: [...f.produtos, { estoqueId: item.id, nome, tamanho: item._tamanho ?? '', qtd: '1', precoUnitario: preco, desconto: '0', precoCusto: custo }],
    }))
    setProductSearch('')
    setProductDropdown(false)
    setTimeout(() => productSearchRef.current?.focus(), 0)
  }

  /* Adiciona um produto digitado à mão (não está no estoque) — ex.: venda de
     peça antiga que nunca foi cadastrada. Não mexe no estoque; preço é digitado. */
  function addProdutoLivre() {
    const nome = productSearch.trim()
    if (!nome) return
    setForm(f => ({
      ...f,
      produtos: [...f.produtos, { estoqueId: '', nome, tamanho: '', qtd: '1', precoUnitario: '', desconto: '0', precoCusto: '' }],
    }))
    setProductSearch('')
    setProductDropdown(false)
    setTimeout(() => productSearchRef.current?.focus(), 0)
  }

  /* Abre o cadastro rápido de produto (salva no estoque) com o nome digitado */
  function abrirCadastroProduto() {
    setProdNome(productSearch.trim())
    setProdMarca(''); setProdCategoria(''); setProdPrecoVenda(''); setProdPrecoCusto(''); setProdTamanho(''); setProdQtd('1')
    setProductDropdown(false)
    setCadastrandoProd(true)
  }

  /* Cadastra o produto no estoque e já adiciona 1 unidade à venda */
  async function cadastrarProdutoRapido() {
    const nome = prodNome.trim()
    if (!nome) { showToast('Informe o nome do produto.', 'error'); return }
    const pv = parseFloat(prodPrecoVenda.replace(',', '.')) || 0
    if (pv <= 0) { showToast('Informe o preço de venda.', 'error'); return }
    const pc = prodPrecoCusto.trim() ? (parseFloat(prodPrecoCusto.replace(',', '.')) || null) : null
    const tam = prodTamanho.trim()
    const qtd = Math.max(1, parseInt(prodQtd) || 1)
    setSalvandoProd(true)
    /* Encaixa a marca na grafia já existente (ignora maiúscula/espaço) pra não
       criar marca duplicada tipo "aramis" vs "Aramis". */
    const marcasExistentes = [...new Set(estoqueItems.map(i => i.marca).filter(Boolean))] as string[]
    const marcaTrim = prodMarca.trim()
    const marcaFinal = marcaTrim ? (marcasExistentes.find(m => m.toLowerCase() === marcaTrim.toLowerCase()) ?? marcaTrim) : null
    const { data, error } = await supabase.from('estoque').insert({
      user_id: user.id,
      nome,
      marca: marcaFinal,
      categoria: prodCategoria || null,
      preco_venda: pv,
      preco_custo: pc,
      tamanhos: [{ tamanho: tam || 'UN', qtd }],
      status: 'disponivel',
    }).select('id, nome, marca').single()
    setSalvandoProd(false)
    if (error || !data) { showToast(error?.message ?? 'Erro ao cadastrar produto.', 'error'); return }
    const nomeLinha = data.nome + (tam ? ` ${tam}` : '') + (data.marca ? ` (${data.marca})` : '')
    setForm(f => ({
      ...f,
      produtos: [...f.produtos, { estoqueId: data.id, nome: nomeLinha, tamanho: tam, qtd: '1', precoUnitario: String(pv), desconto: '0', precoCusto: pc != null ? String(pc) : '' }],
    }))
    setCadastrandoProd(false)
    setProductSearch('')
    showToast('Produto cadastrado no estoque!')
  }

  function onScanBarcode(barcode: string) {
    setShowScanner(false)
    const found = estoqueItems.find(e => e.codigo_barras === barcode)
    if (found) { addFromSearch({ ...found, _tamanho: null }); showToast(`Produto encontrado: ${found.nome}`) }
    else showToast(`Código ${barcode} não encontrado no estoque`, 'error')
  }

  function onLabelScanned(data: ScanLabelResult) {
    setShowScanner(false)
    if (!data.nome && !data.marca) { showToast('Não foi possível identificar o produto', 'error'); return }
    const nomeLower  = (data.nome  ?? '').toLowerCase()
    const marcaLower = (data.marca ?? '').toLowerCase()
    const scored = estoqueItems.map(item => {
      let score = 0
      const itemNome  = item.nome.toLowerCase()
      const itemMarca = (item.marca ?? '').toLowerCase()
      nomeLower.split(' ').filter(w => w.length > 2).forEach(w => { if (itemNome.includes(w)) score += 2 })
      if (marcaLower && itemMarca.includes(marcaLower)) score += 3
      if (data.tamanho && (item.tamanhos ?? []).some(t => t.tamanho.toLowerCase() === data.tamanho!.toLowerCase())) score += 2
      return { item, score }
    }).filter(s => s.score > 0).sort((a, b) => b.score - a.score)
    if (scored.length > 0) {
      const matchedTamanho = data.tamanho
        ? ((scored[0].item.tamanhos ?? []).find(t => t.tamanho.toLowerCase() === data.tamanho!.toLowerCase())?.tamanho ?? data.tamanho)
        : null
      addFromSearch({ ...scored[0].item, _tamanho: matchedTamanho })
      showToast(`Produto: ${scored[0].item.nome}`)
    } else {
      setForm(f => ({
        ...f,
        produtos: [...f.produtos, { estoqueId: '', nome: [data.nome, data.marca, data.tamanho].filter(Boolean).join(' '), tamanho: data.tamanho ?? '', qtd: '1', precoUnitario: '', desconto: '0', precoCusto: '' }],
      }))
      showToast('Produto não encontrado no estoque — verifique o nome', 'error')
    }
  }

  function calcLinhaTotal(p: FormProduto): number {
    const preco = parseFloat(p.precoUnitario) || 0
    const qtd   = parseFloat(p.qtd) || 1
    const desc  = parseFloat(p.desconto) || 0
    return preco * qtd * (1 - desc / 100)
  }

  const subtotalProdutos = form.produtos.some(p => p.precoUnitario)
    ? form.produtos.reduce((s, p) => s + calcLinhaTotal(p), 0)
    : null

  const descontoVendaNum = parseFloat(descontoVendaValor) || 0
  const descontoVendaAmt = subtotalProdutos != null && descontoVendaNum > 0
    ? (descontoVendaTipo === '%' ? subtotalProdutos * descontoVendaNum / 100 : descontoVendaNum)
    : 0

  const totalSugerido = subtotalProdutos != null ? Math.max(0, subtotalProdutos - descontoVendaAmt) : null
  const totalBruto = totalSugerido != null ? totalSugerido : (parseFloat(form.valor) || 0)

  /* HAVER: saldo do cliente selecionado e quanto dele está sendo usado
     nesta venda. O total a pagar cai pelo valor usado. */
  const saldoHaverCliente = form.clienteId ? (saldosHaver[form.clienteId] ?? 0) : 0
  const haverUsado = Math.min(Math.max(parseFloat(usarHaver) || 0, 0), saldoHaverCliente, totalBruto)
  const totalFinal = Math.max(0, totalBruto - haverUsado)

  const produtosAgrupados: ProdutoAgrupado[] = (() => {
    if (productSearch.length < 1) return []
    const tokens = normBusca(productSearch).split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return []

    // pontua cada produto: todo termo precisa casar (exato ou com erro leve)
    const ranked = estoqueItems.map(e => {
      const haystack = normBusca([e.nome, e.marca, e.cor, e.codigo_barras, e.codigo_produto].filter(Boolean).join(' '))
      const palavras = haystack.split(/\s+/).filter(Boolean)
      let score = 0
      for (const t of tokens) {
        const s = pontuaToken(t, palavras, haystack)
        if (s === 0) return null            // esse termo não casou de jeito nenhum → fora
        score += s
      }
      // bônus: nome do produto começa com o texto buscado (match mais óbvio primeiro)
      if (normBusca(e.nome).startsWith(tokens[0])) score += 40
      return { e, score }
    }).filter((x): x is { e: typeof estoqueItems[number]; score: number } => x != null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)

    // agrupa por modelo: normalmente já é 1 cadastro = 1 modelo (cor fixa,
    // só o tamanho varia dentro de `tamanhos`), mas alguns fornecedores
    // importados (ex.: Aramis) criam uma LINHA DE ESTOQUE por tamanho —
    // junta essas linhas pela chave de nome (ignora tamanho/código) + marca,
    // senão o mesmo modelo aparece repetido e sem o estoque somado
    const grupos = new Map<string, typeof ranked[number]['e'][]>()
    const ordem: string[] = []
    for (const { e } of ranked) {
      const chave = `${chaveProd(e.nome)}|${normBusca(e.marca ?? '')}`
      const lista = grupos.get(chave)
      if (lista) lista.push(e)
      else { grupos.set(chave, [e]); ordem.push(chave) }
    }

    return ordem.map(chave => {
      const itens = grupos.get(chave)!
      const base = itens[0]
      const tamanhos: TamanhoQtd[] = []
      for (const it of itens) for (const t of (it.tamanhos ?? [])) if (t.qtd > 0) tamanhos.push(t)
      const codigos = itens.map(it => it.codigo_produto).filter((c): c is string => !!c)
      const codigoBase = itens.length > 1 ? (prefixoComumChars(codigos) || codigos[0] || null) : base.codigo_produto
      // quando juntou mais de uma linha, o nome de cada uma tinha o próprio
      // tamanho no final (ex.: "...118 G") -- tira, já que agora o tamanho é
      // escolhido pelos chips, não faz sentido repetir um tamanho só no nome
      const nome = itens.length > 1 ? (base.nome.replace(/\s+(PP|P|M|G|GG|XG|XGG|XGGG|U|UN)$/i, '').trim() || base.nome) : base.nome
      return { ...base, nome, codigo_produto: codigoBase, _tamanhos: tamanhos }
    })
  })()

  /* ── Toast ── */

  function showToast(msg: string, type: 'success' | 'error' = 'success') {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4000)
  }

  /* ── Drawer ── */

  /* ── Payment helpers ── */

  function updateSlot(idx: number, updates: Partial<PagSlot>) {
    setPagSlots(slots => {
      const updated = slots.map((s, i) => i === idx ? { ...s, ...updates } : s)
      if (idx === 0 && isHibrido && updated.length === 2 && updates.valor !== undefined) {
        const rem = Math.max(0, totalFinal - (parseFloat(updates.valor) || 0))
        updated[1] = { ...updated[1], valor: rem.toFixed(2) }
      }
      return updated
    })
  }

  function enableHibrido() {
    const s0Val = parseFloat(pagSlots[0].valor) > 0 ? pagSlots[0].valor : totalFinal.toFixed(2)
    const s1Val = Math.max(0, totalFinal - parseFloat(s0Val)).toFixed(2)
    setPagSlots([{ ...pagSlots[0], valor: s0Val }, { ...emptySlot(), valor: s1Val }])
    setIsHibrido(true)
  }

  function disableHibrido() {
    setPagSlots([pagSlots[0]])
    setIsHibrido(false)
  }

  function buildFP(): string {
    if (isHibrido) {
      return pagSlots.filter(s => s.metodo).map(s => {
        const m = s.metodo === 'credito' && s.parcelas ? `credito_${s.parcelas}x` : s.metodo
        return `${m}:${(parseFloat(s.valor) || 0).toFixed(2)}`
      }).join('+')
    }
    const s = pagSlots[0]
    if (!s.metodo) return ''
    if (s.metodo === 'crediario') return 'crediario'
    return s.metodo === 'credito' && s.parcelas ? `credito_${s.parcelas}x` : s.metodo
  }

  function canConfirmPayment(): boolean {
    if (isHibrido) return pagSlots.every(s => s.metodo && (s.metodo !== 'credito' || !!s.parcelas) && parseFloat(s.valor) > 0)
    const s = pagSlots[0]
    if (s.metodo === 'crediario') {
      const entrada = parseFloat(crEntrada) || 0
      return !!form.clienteId && crParcelas !== null && crDataPrimeira !== ''
        && entrada >= 0 && entrada < totalFinal
    }
    return !!s.metodo && (s.metodo !== 'credito' || !!s.parcelas)
  }

  function labelFromSlots(): string {
    if (!pagSlots[0].metodo) return ''
    if (isHibrido) {
      return pagSlots.filter(s => s.metodo).map(s => {
        const m = s.metodo === 'credito' && s.parcelas ? `credito_${s.parcelas}x` : s.metodo
        return `${labelMetodo(m)}${s.valor ? ` ${formatBRL(parseFloat(s.valor))}` : ''}`
      }).join(' + ')
    }
    const s = pagSlots[0]
    if (s.metodo === 'crediario') return `Crediário${crParcelas ? ` ${crParcelas}x` : ''}`
    const m = s.metodo === 'credito' && s.parcelas ? `credito_${s.parcelas}x` : s.metodo
    return labelMetodo(m)
  }

  function resetPayment() {
    setPagSlots([emptySlot()]); setIsHibrido(false)
    setCrEntrada(''); setCrFormaEntrada('pix'); setCrParcelas(null); setCrDataPrimeira('')
    setTrocoEmHaver(false); setUsarHaver('')
  }

  /* ── Caixa ── */

  function calcResumo(vs: Venda[]): Record<string, number> {
    const r: Record<string, number> = {}
    for (const v of vs) {
      const fp = v.forma_pagamento || ''
      if (!fp) {
        r['outros'] = (r['outros'] || 0) + Number(v.valor)
      } else if (fp.includes('+')) {
        fp.split('+').forEach(p => {
          const [m, amount] = p.split(':')
          const key = m.startsWith('credito_') ? 'credito' : m
          r[key] = (r[key] || 0) + (parseFloat(amount) || 0)
        })
      } else {
        /* venda no crediário: o valor é a entrada — entra no caixa na
           forma em que a entrada foi paga (pix/dinheiro/…), não numa
           gaveta genérica "crediario" */
        const formaEntrada = fp === 'crediario' ? entradaFormaPorVenda[v.id] : null
        const key = formaEntrada ?? (fp.startsWith('credito_') ? 'credito' : fp)
        r[key] = (r[key] || 0) + Number(v.valor)
      }
    }
    return r
  }

  async function handleAbrirCaixa() {
    setCaixaLoading(true)
    const { data, error } = await supabase.from('caixas').insert({
      user_id: user.id,
      troco_inicial: 0,
      status: 'aberto',
    }).select().single()
    if (error) { showToast(error.message, 'error'); setCaixaLoading(false); return }
    setCaixa(data as Caixa)
    setCaixaLoading(false)
    showToast('Caixa aberto.')
  }

  function findCaixaIdForDate(date: string): string | null {
    if (!date || date >= TODAY) return caixa?.id ?? null
    const match = historicoList.find(c => {
      const aberturaDate = c.data_abertura.split('T')[0]
      const fechamentoDate = c.data_fechamento ? c.data_fechamento.split('T')[0] : aberturaDate
      return aberturaDate <= date && date <= fechamentoDate
    })
    return match?.id ?? null
  }

  async function handleFecharCaixa() {
    if (!caixa) return
    setCaixaLoading(true)
    const vendasDoCaixa = vendas.filter(v => v.caixa_id === caixa.id)
    const resumo = calcResumo(vendasDoCaixa)
    const totalVendas = vendasDoCaixa.reduce((s, v) => s + Number(v.valor), 0)
    const valorEsperado = caixa.troco_inicial + (resumo['dinheiro'] || 0)
    const contado = parseFloat(valorContado) || 0
    const diferenca = contado - valorEsperado
    const { data, error } = await supabase
      .from('caixas')
      .update({
        data_fechamento: new Date().toISOString(),
        total_vendas: totalVendas,
        resumo_pagamentos: resumo,
        valor_esperado: valorEsperado,
        valor_contado: contado,
        diferenca,
        status: 'fechado',
      })
      .eq('id', caixa.id)
      .select()
      .single()
    if (error) { showToast(error.message, 'error'); setCaixaLoading(false); return }
    setCaixa(null)
    setHistoricoList(h => [data as Caixa, ...h])
    setShowFecharCaixa(false)
    setValorContado('')
    setCaixaLoading(false)
    showToast('Caixa fechado.')
  }

  /* ── Drawer ── */

  function openNew() {
    setEditing(null); setForm(EMPTY); setFormError('')
    setClienteDropdown(false); setShowPayment(false)
    resetPayment(); setDescontoVendaTipo('%'); setDescontoVendaValor('')
    setDrawer(true)
  }

  /* Atalho de 1 toque vindo de fora (ex.: Painel, ou "Registrar venda dessa
     peça" no quadrinho do WhatsApp) — abre direto o Nova Venda sem precisar
     entrar em Vendas e só então achar o botão. Lê via window.location (não
     useSearchParams) pra não exigir Suspense aqui. Opcionalmente já vem com
     o produto (estoqueId/nome/tamanho/preco) e/ou o cliente pré-preenchidos. */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('nova') !== '1') return
    openNew()

    /* Carrinho do WhatsApp -- vários itens de uma vez (?itens=JSON) */
    const itensParam = params.get('itens')
    if (itensParam) {
      try {
        const itens = JSON.parse(itensParam) as { estoqueId?: string; nome: string; tamanho?: string; preco?: number }[]
        if (itens.length > 0) {
          setForm(f => ({
            ...f,
            produtos: itens.map(it => ({ ...EMPTY_PRODUTO, estoqueId: it.estoqueId ?? '', nome: it.nome, tamanho: it.tamanho ?? '', precoUnitario: it.preco != null ? String(it.preco) : '' })),
          }))
        }
      } catch { /* JSON inválido -- ignora, abre o Nova Venda em branco */ }
    }

    const estoqueId = params.get('estoqueId') ?? ''
    const nome = params.get('nome') ?? ''
    const tamanho = params.get('tamanho') ?? ''
    const preco = params.get('preco') ?? ''
    if (!itensParam && (estoqueId || nome)) {
      setForm(f => ({ ...f, produtos: [{ ...EMPTY_PRODUTO, estoqueId, nome, tamanho, precoUnitario: preco }] }))
    }

    const clienteId = params.get('clienteId')
    if (clienteId) {
      supabase.from('clientes').select('id, nome').eq('id', clienteId).maybeSingle()
        .then(({ data }) => { if (data) setForm(f => ({ ...f, clienteId: data.id, clienteNome: data.nome, clienteSearch: data.nome })) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function openEdit(v: Venda) {
    setEditing(v)
    const fp = v.forma_pagamento ?? ''
    const { slots, hibrido } = fpToSlots(fp)
    setPagSlots(slots); setIsHibrido(hibrido)
    setForm({
      clienteSearch: v.cliente_nome,
      clienteId: v.cliente_id ?? '',
      clienteNome: v.cliente_nome,
      valor: String(v.valor),
      dataVenda: v.data_venda,
      forma_pagamento: fp,
      produtos: (v.produtos ?? []).map(p => ({
        estoqueId: '',
        nome: p.nome,
        tamanho: '',
        qtd: String(p.qtd),
        precoUnitario: p.preco_unitario != null ? String(p.preco_unitario) : '',
        desconto: p.desconto != null ? String(p.desconto) : '0',
        precoCusto: p.preco_custo != null ? String(p.preco_custo) : '',
      })),
    })
    setFormError(''); setClienteDropdown(false); setProductSearch(''); setProductDropdown(false)
    setShowPayment(false); setDrawer(true)
  }

  function closeDrawer() {
    setDrawer(false); setEditing(null); setFormError('')
    setClienteDropdown(false); setProductSearch(''); setProductDropdown(false); setShowScanner(false)
    setShowPayment(false); resetPayment()
    setDescontoVendaTipo('%'); setDescontoVendaValor('')
    setIsPresente(false); setTipoPresente(''); setObsPresente(''); setPresenteTamanho(''); setAgradecer(true); setCpfNota(''); setEmitirCupomNaVenda(fiscalAtivo)
    setClienteDependentes([]); setSelectedDepId('')
  }

  /* ── Vender (new) → open payment overlay ── */

  function handleVender() {
    if (!form.dataVenda) { setFormError('Informe a data.'); return }
    if (totalFinal <= 0) { setFormError('Adicione produtos com preço ou informe o valor.'); return }
    setFormError('')
    resetPayment()
    setShowPayment(true)
  }

  /* ── Confirm payment ── */

  function handlePaymentConfirm() {
    if (editing) {
      setShowPayment(false) // edit: just update state, save manually
    } else {
      handleSaveWithPayment()
    }
  }

  /* ── Baixa/devolução de estoque ──
     sinal -1 = venda (baixa) | sinal +1 = exclusão/edição (devolve).
     Sem isso a IA oferecia produto já vendido. */
  async function ajustarEstoque(produtos: Produto[], sinal: 1 | -1) {
    for (const p of produtos) {
      const delta = (Number(p.qtd) || 1) * sinal

      /* Resolve o produto no estoque: pelo vínculo (estoque_id) ou, se não
         tiver (venda antiga/digitada), casa por nome+marca. Sem isso, a troca
         de um produto sem vínculo não repunha o estoque. */
      let estoqueId = p.estoque_id ?? null
      let tamanhosRow: { tamanho: string; qtd: number }[] | null = null
      if (estoqueId) {
        const { data: item } = await supabase.from('estoque').select('tamanhos').eq('id', estoqueId).maybeSingle()
        tamanhosRow = (item?.tamanhos as { tamanho: string; qtd: number }[]) ?? null
      } else if (p.nome) {
        const m = p.nome.match(/^(.*?)\s*\(([^)]*)\)\s*$/)   // "Nome (Marca)"
        const nomeBase = (m ? m[1] : p.nome).trim()
        const marca = m ? m[2].trim() : null
        let q = supabase.from('estoque').select('id, tamanhos').eq('user_id', user.id).ilike('nome', nomeBase)
        if (marca) q = q.ilike('marca', marca)
        const { data: cand } = await q.limit(1).maybeSingle()
        if (cand) { estoqueId = cand.id; tamanhosRow = (cand.tamanhos as { tamanho: string; qtd: number }[]) ?? null }
      }
      if (!estoqueId || !tamanhosRow) continue

      const tamanhos = [...tamanhosRow]
      let idx = p.tamanho
        ? tamanhos.findIndex(t => String(t.tamanho).toLowerCase() === String(p.tamanho).toLowerCase())
        : -1
      if (idx < 0) {
        /* venda sem tamanho definido: baixa no primeiro tamanho com saldo */
        idx = sinal < 0 ? tamanhos.findIndex(t => (Number(t.qtd) || 0) > 0) : 0
      }
      if (idx < 0 || !tamanhos[idx]) continue
      tamanhos[idx] = { ...tamanhos[idx], qtd: Math.max(0, (Number(tamanhos[idx].qtd) || 0) + delta) }
      await supabase.from('estoque').update({ tamanhos }).eq('id', estoqueId)
    }
  }

  /* ── Troca de produto ──
     Produtos que VOLTAM entram no estoque (+1); os que SAEM baixam (-1).
     A diferença de valor (saem − voltam) é registrada: positiva vira uma
     entrada de venda; negativa vira crédito (haver) do cliente. */
  async function confirmarTroca(dados: {
    voltam: EstoqueFlat[]
    saem: EstoqueFlat[]
    clienteId: string | null
    clienteNome: string
    formaPagamento: string
    diferenca: number
  }) {
    setSaving(true)
    try {
      const paraProduto = (it: EstoqueFlat): Produto => ({
        nome: it.nome + (it._tamanho ? ` ${it._tamanho}` : '') + (it.marca ? ` (${it.marca})` : ''),
        qtd: 1, tamanho: it._tamanho ?? undefined, estoque_id: it.id,
        preco_unitario: it.preco_venda ?? undefined,
      })
      await ajustarEstoque(dados.voltam.map(paraProduto), 1)   // devolve ao estoque
      await ajustarEstoque(dados.saem.map(paraProduto), -1)    // baixa os novos

      const hoje = hojeLoja()
      const nomesSai = dados.saem.map(s => s.nome + (s._tamanho ? ` ${s._tamanho}` : '')).join(', ')
      const nomesVolta = dados.voltam.map(v => v.nome + (v._tamanho ? ` ${v._tamanho}` : '')).join(', ')

      if (dados.diferenca > 0.001) {
        /* Cliente pagou a diferença → entra como venda do valor da diferença */
        const { data } = await supabase.from('vendas').insert({
          user_id: user.id,
          cliente_id: dados.clienteId || null,
          cliente_nome: dados.clienteNome.trim() || 'Avulso',
          valor: Number(dados.diferenca.toFixed(2)),
          data_venda: hoje,
          forma_pagamento: dados.formaPagamento || null,
          caixa_id: findCaixaIdForDate(hoje),
          produtos: [{ nome: `Troca — levou: ${nomesSai} / devolveu: ${nomesVolta}`, qtd: 1, preco_unitario: Number(dados.diferenca.toFixed(2)) }],
        }).select().single()
        if (data) setVendas(vs => [data as Venda, ...vs])
      } else if (dados.diferenca < -0.001 && dados.clienteId) {
        /* Loja deve → vira crédito (haver) do cliente pra usar depois */
        const credito = Number(Math.abs(dados.diferenca).toFixed(2))
        await supabase.from('cliente_creditos').insert({
          user_id: user.id, cliente_id: dados.clienteId, valor: credito, tipo: 'troco',
          descricao: `Diferença de troca — levou: ${nomesSai} / devolveu: ${nomesVolta}`,
        })
        setSaldosHaver(m => ({ ...m, [dados.clienteId as string]: (m[dados.clienteId as string] ?? 0) + credito }))
      }

      showToast('Troca registrada — estoque atualizado.')
      setShowTroca(false)
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Erro ao registrar a troca.', 'error')
    } finally {
      setSaving(false)
    }
  }

  /* ── Venda no crediário: transação única no banco ──
     Venda + baixa de estoque + haver usado + crediário + parcelas
     numa função só (registrar_venda_crediario, mesmo desenho da
     portinha). Se qualquer parte falhar, nada é gravado. Antes da
     migration ser aplicada, avisa e não grava pelo caminho antigo. */
  async function registrarVendaCrediario(payload: Record<string, unknown>, totalVenda: number) {
    const entrada = parseFloat(crEntrada) || 0
    const { data, error } = await supabase.rpc('registrar_venda_crediario', {
      p_payload: {
        cliente_id: payload.cliente_id,
        cliente_nome: payload.cliente_nome,
        total: totalVenda,
        entrada,
        forma_entrada: entrada > 0 ? crFormaEntrada : null,
        num_parcelas: crParcelas ?? 1,
        primeira_parcela: crDataPrimeira,
        data_venda: payload.data_venda,
        caixa_id: payload.caixa_id,
        haver_usado: haverUsado > 0 ? Number(haverUsado.toFixed(2)) : 0,
        presente: payload.presente,
        tipo_presente: payload.tipo_presente,
        obs_presente: payload.obs_presente,
        presente_tamanho: payload.presente_tamanho,
        para_dependente_id: payload.para_dependente_id,
        para_dependente_nome: payload.para_dependente_nome,
        cpf_nota: payload.cpf_nota,
        produtos: payload.produtos,
      },
    })
    if (error) {
      setFormError(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message)
      setSaving(false); setShowPayment(false)
      return
    }
    const vendaId = (data as { venda_id: string }).venda_id
    const crediarioId = (data as { crediario_id: string }).crediario_id

    /* Relê venda e crediário gravados pra tela refletir o banco */
    const [{ data: vendaRow }, { data: crRow }] = await Promise.all([
      supabase.from('vendas').select('*').eq('id', vendaId).single(),
      supabase.from('crediario').select('*, parcelas_crediario(*)').eq('id', crediarioId).single(),
    ])
    if (vendaRow) setVendas(vs => [vendaRow as Venda, ...vs])
    if (crRow) setCrediarios(cs => [crRow as CrediarioItem, ...cs])
    if (haverUsado > 0 && payload.cliente_id) {
      setSaldosHaver(m => ({
        ...m,
        [payload.cliente_id as string]: (m[payload.cliente_id as string] ?? 0) - haverUsado,
      }))
    }

    showToast('Venda no crediário registrada.')
    const produtos = payload.produtos as Produto[]
    if (produtos.length > 0) {
      fetch('/api/marcar-plano-vendido', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mes: String(payload.data_venda).slice(0, 7),
          data_venda: payload.data_venda,
          produtos_vendidos: produtos,
        }),
      }).catch(() => {})
    }
    if (payload.cliente_id && !isPresente && agradecer) {
      fetch('/api/pos-venda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clienteId: payload.cliente_id, clienteNome: payload.cliente_nome }),
      }).catch(() => {})
    }
    setSaving(false); closeDrawer()
    if (emitirCupomNaVenda && fiscalAtivo && vendaRow) emitirCupom(vendaRow as Venda)
  }

  /* ── Save with payment (new venda) ── */

  async function handleSaveWithPayment() {
    const fp = buildFP()
    const totalVenda = totalFinal > 0 ? totalFinal : parseFloat(form.valor) || 0

    // Modo funcionária: bloqueia desconto total acima do limite (ex.: desconto em R$)
    if (modo === 'funcionaria') {
      const bruto = form.produtos.reduce((s, p) => s + (Number(p.precoUnitario) || 0) * (Number(p.qtd) || 1), 0)
      if (bruto > 0 && (bruto - totalVenda) / bruto > descontoMaxPct / 100 + 0.001) {
        setFormError(`Desconto acima de ${descontoMaxPct}% não é permitido no modo funcionária.`)
        setShowPayment(false)
        return
      }
    }

    setSaving(true)
    // crediário: só a entrada entra no caixa agora; o restante é recebido nas parcelas
    const valor = fp === 'crediario' ? (parseFloat(crEntrada) || 0) : totalVenda
    const selectedDep = clienteDependentes.find(d => d.id === selectedDepId)
    const payload = {
      user_id: user.id,
      cliente_id: form.clienteId || null,
      cliente_nome: form.clienteNome.trim() || 'Avulso',
      valor,
      data_venda: form.dataVenda,
      forma_pagamento: fp || null,
      caixa_id: findCaixaIdForDate(form.dataVenda),
      presente: isPresente,
      tipo_presente: isPresente && tipoPresente ? tipoPresente : null,
      obs_presente: isPresente && obsPresente ? obsPresente : null,
      presente_tamanho: isPresente && presenteTamanho ? presenteTamanho : null,
      para_dependente_nome: selectedDep?.nome ?? null,
      para_dependente_id: selectedDepId || null,
      cpf_nota: cpfNota.replace(/\D/g, '').length === 11 ? cpfNota.replace(/\D/g, '') : null,
      produtos: form.produtos.filter(p => p.nome.trim()).map(p => ({
        nome: p.nome.trim(),
        tamanho: p.tamanho || undefined,
        qtd: Number(p.qtd) || 1,
        preco_unitario: p.precoUnitario ? Number(p.precoUnitario) : null,
        desconto: p.desconto ? Number(p.desconto) : null,
        preco_custo: p.precoCusto ? Number(p.precoCusto) : null,
        estoque_id: p.estoqueId || undefined,
      })),
    }
    if (fp === 'crediario') {
      await registrarVendaCrediario(payload as unknown as Record<string, unknown>, totalVenda)
      return
    }
    const { data, error } = await supabase.from('vendas').insert(payload).select().single()
    if (error) { setFormError(error.message); setSaving(false); setShowPayment(false); return }
    setVendas(vs => [data, ...vs])

    /* Baixa no estoque dos itens vendidos */
    await ajustarEstoque(payload.produtos as Produto[], -1)

    /* ── HAVER (crédito do cliente) ──
       Lança no livro-razão: o troco que ficou guardado (+) e/ou o saldo
       que o cliente usou nesta compra (−). O trigger do banco recalcula
       o saldo do cliente sozinho. */
    if (payload.cliente_id) {
      const trocoAtual = pagSlots[0]?.metodo === 'dinheiro' && pagSlots[0]?.recebido
        ? (parseFloat(pagSlots[0].recebido) || 0) - totalFinal
        : 0
      const lancamentos: Record<string, unknown>[] = []
      if (trocoEmHaver && trocoAtual > 0) {
        lancamentos.push({
          user_id: user.id, cliente_id: payload.cliente_id, venda_id: data?.id ?? null,
          valor: Number(trocoAtual.toFixed(2)), tipo: 'troco',
          descricao: `Troco não devolvido na venda de ${formatBRL(totalFinal)}`,
        })
      }
      if (haverUsado > 0) {
        lancamentos.push({
          user_id: user.id, cliente_id: payload.cliente_id, venda_id: data?.id ?? null,
          valor: -Number(haverUsado.toFixed(2)), tipo: 'uso',
          descricao: `Usado na compra de ${formatBRL(totalBruto)}`,
        })
      }
      if (lancamentos.length > 0) {
        const { error: haverErr } = await supabase.from('cliente_creditos').insert(lancamentos)
        if (!haverErr) {
          const delta = lancamentos.reduce((s, l) => s + Number(l.valor), 0)
          setSaldosHaver(m => ({ ...m, [payload.cliente_id as string]: (m[payload.cliente_id as string] ?? 0) + delta }))
        }
      }
    }

    showToast('Venda registrada.')
    if (payload.produtos.length > 0) {
      const mes = payload.data_venda.slice(0, 7)
      fetch('/api/marcar-plano-vendido', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mes, data_venda: payload.data_venda, produtos_vendidos: payload.produtos }),
      }).catch(() => {})
    }
    /* Mensagem de pós-venda via WhatsApp (não dispara para presentes, nem quando
       o dono desliga — útil pra vendas lançadas com atraso, que soariam estranhas). */
    if (payload.cliente_id && !isPresente && agradecer) {
      fetch('/api/pos-venda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clienteId: payload.cliente_id, clienteNome: payload.cliente_nome }),
      }).catch(() => {})
    }
    setSaving(false); closeDrawer()
    /* Emite o cupom fiscal (NFC-e) da venda recém-criada, se escolhido.
       A venda já foi salva acima — se a emissão falhar, a venda NÃO se perde;
       o cupom pode ser reemitido pelo botão na lista. */
    if (emitirCupomNaVenda && fiscalAtivo && data) emitirCupom(data as Venda)
  }

  async function handleDeleteCrediario(crId: string) {
    setDeletingCr(crId)
    await supabase.from('parcelas_crediario').delete().eq('crediario_id', crId)
    const { error } = await supabase.from('crediario').delete().eq('id', crId)
    if (!error) {
      setCrediarios(cs => cs.filter(c => c.id !== crId))
      showToast('Crediário removido.')
    } else showToast(error.message, 'error')
    setDeletingCr(null); setConfirmDelCr(null)
  }

  /* Relê crediários abertos + livro de pagamentos depois de receber/
     estornar, pra tela sempre refletir o banco. */
  async function recarregarCrediarios() {
    const [{ data: crs }, { data: pags }] = await Promise.all([
      supabase.from('crediario').select('*, parcelas_crediario(*)')
        .eq('user_id', user.id).eq('status', 'aberto')
        .order('created_at', { ascending: false }),
      supabase.from('crediario_pagamentos').select('*')
        .eq('user_id', user.id)
        .order('data_pagamento', { ascending: false })
        .order('registrado_em', { ascending: false }),
    ])
    if (crs) setCrediarios(crs as CrediarioItem[])
    if (pags) setPagamentosCrediario(pags as PagamentoLivro[])
  }

  /* Receber parcela: transação única no banco (livro de pagamentos +
     parcelas + lançamento no caixa + status). Valor parcial não apaga
     mais o original; a data é a que o cliente pagou de verdade. */
  async function handleReceberParcela(
    crediarioId: string,
    parcelaId: string,
    dados: { valor: number; forma: string; dataPagamento: string },
  ) {
    const { data, error } = await supabase.rpc('receber_crediario', {
      p_crediario_id: crediarioId,
      p_parcela_id: parcelaId,
      p_valor: dados.valor,
      p_forma: dados.forma,
      p_data_pagamento: dados.dataPagamento,
      p_recebido_por: modo === 'funcionaria' ? 'Funcionária' : 'Dono',
    })
    if (error) {
      showToast(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message, 'error')
      return
    }
    setPagandoParcela(null)
    const vendaId = (data as { venda_id?: string })?.venda_id
    if (vendaId) {
      const { data: vendaRow } = await supabase.from('vendas').select('*').eq('id', vendaId).single()
      if (vendaRow) setVendas(vs => [vendaRow as Venda, ...vs])
    }
    await recarregarCrediarios()
    showToast(`Recebido ${formatBRL(dados.valor)} e lançado no faturamento.`)
  }

  /* Estornar recebimento: o livro guarda o estorno, nada é apagado;
     parcela reabre e o lançamento sai do caixa. */
  async function handleEstornarPagamento(grupoId: string) {
    const { data, error } = await supabase.rpc('estornar_pagamento_crediario', {
      p_grupo_id: grupoId,
      p_motivo: null,
    })
    if (error) {
      showToast(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message, 'error')
      return
    }
    const vendaId = (data as { venda_id?: string })?.venda_id
    if (vendaId) setVendas(vs => vs.filter(v => v.id !== vendaId))
    await recarregarCrediarios()
    showToast('Recebimento estornado — parcela reaberta.')
  }

  /* ── Save edit ── */

  async function handleSave() {
    const finalValor = totalFinal > 0 ? totalFinal : Number(form.valor)
    if (finalValor <= 0) { setFormError('Adicione produtos com preço ou informe o valor.'); return }
    if (!form.dataVenda) { setFormError('Informe a data.'); return }
    setSaving(true); setFormError('')

    const payload = {
      cliente_id: form.clienteId || null,
      cliente_nome: form.clienteNome.trim() || 'Avulso',
      valor: finalValor,
      data_venda: form.dataVenda,
      forma_pagamento: buildFP() || null,
      produtos: form.produtos.filter(p => p.nome.trim()).map(p => ({
        nome: p.nome.trim(),
        tamanho: p.tamanho || undefined,
        qtd: Number(p.qtd) || 1,
        preco_unitario: p.precoUnitario ? Number(p.precoUnitario) : null,
        desconto: p.desconto ? Number(p.desconto) : null,
        preco_custo: p.precoCusto ? Number(p.precoCusto) : null,
        estoque_id: p.estoqueId || undefined,
      })),
    }
    const { data, error } = await supabase.from('vendas').update(payload).eq('id', editing!.id).select()
    if (error) { setFormError(error.message); setSaving(false); return }
    const updated = data?.[0] ?? { ...editing!, ...payload }
    setVendas(vs => vs.map(v => v.id === editing!.id ? updated : v))

    /* Se a venda tem crediário vinculado, move ele junto com o cliente
       (corrige quando a venda foi lançada no cliente errado e depois editada). */
    await supabase.from('crediario')
      .update({ cliente_id: payload.cliente_id, cliente_nome: payload.cliente_nome })
      .eq('venda_id', editing!.id).eq('user_id', user.id)
    setCrediarios(cs => cs.map(c => c.venda_id === editing!.id
      ? { ...c, cliente_id: payload.cliente_id, cliente_nome: payload.cliente_nome }
      : c))

    /* Ajusta estoque: devolve os itens antigos e baixa os novos */
    await ajustarEstoque((editing!.produtos ?? []) as Produto[], 1)
    await ajustarEstoque(payload.produtos as Produto[], -1)

    showToast('Venda atualizada.')
    setSaving(false); closeDrawer()
  }

  /* ── CSV import ── */

  function handleCSVChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const text = ev.target?.result as string
      const lines = text.trim().split(/\r?\n/)
      const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/"/g, ''))
      const rows = lines.slice(1)
        .map(line => {
          const vals = line.split(',')
          const obj: Record<string, string> = {}
          headers.forEach((h, i) => { obj[h] = (vals[i] ?? '').trim().replace(/"/g, '') })
          return obj
        })
        .filter(r => r['cliente_nome'] && r['valor'])

      if (!rows.length) { showToast('Nenhum dado válido encontrado no CSV.', 'error'); return }

      const inserts = rows.map(r => {
        const produtosRaw = r['produtos'] ?? ''
        const produtos: Produto[] = produtosRaw
          ? produtosRaw.split(';').map(p => {
              const [nome, qtd] = p.split(':')
              return { nome: nome?.trim() ?? p.trim(), qtd: Number(qtd) || 1 }
            }).filter(p => p.nome)
          : []
        return {
          user_id: user.id,
          cliente_nome: r['cliente_nome'],
          cliente_id: null,
          valor: Number(r['valor'].replace(',', '.')) || 0,
          data_venda: r['data_venda'] || TODAY,
          produtos,
        }
      }).filter(r => r.valor > 0)

      if (!inserts.length) { showToast('Nenhuma venda com valor válido.', 'error'); return }
      const { data, error } = await supabase.from('vendas').insert(inserts).select()
      if (error) { showToast(`Erro: ${error.message}`, 'error'); return }
      setVendas(vs => [...(data ?? []), ...vs])
      showToast(`${data?.length ?? 0} venda(s) importada(s).`)
    }
    reader.readAsText(file, 'UTF-8')
    e.target.value = ''
  }

  /* ── Delete ── */

  async function handleDelete(id: string) {
    setDeleting(id)
    const vendaExcluida = vendas.find(v => v.id === id)

    /* Captura os dependentes ANTES de apagar a venda (caso o vínculo seja
       zerado ao excluir): crediário da venda e lançamentos de haver. */
    const { data: crs } = await supabase.from('crediario').select('id').eq('venda_id', id)
    const crIds = (crs ?? []).map(c => c.id as string)

    const { error } = await supabase.from('vendas').delete().eq('id', id)
    if (!error) {
      setVendas(vs => vs.filter(v => v.id !== id))

      /* Apaga o crediário (e as parcelas) daquela venda — senão fica solto */
      if (crIds.length) {
        await supabase.from('parcelas_crediario').delete().in('crediario_id', crIds)
        await supabase.from('crediario').delete().in('id', crIds)
        setCrediarios(cs => cs.filter(c => !crIds.includes(c.id)))
      }
      /* Reverte lançamentos de haver/crédito (troco guardado / uso de saldo)
         desta venda — o trigger do banco recalcula o saldo do cliente. */
      await supabase.from('cliente_creditos').delete().eq('venda_id', id)

      /* Devolve os itens da venda excluída pro estoque */
      await ajustarEstoque((vendaExcluida?.produtos ?? []) as Produto[], 1)
      showToast('Venda removida.')
    }
    else showToast(error.message, 'error')
    setDeleting(null); setConfirmDelete(null)
  }

  /* ── Cupom fiscal (NFC-e) ── */

  async function emitirCupom(venda: Venda) {
    if (!fiscalAtivo) {
      setCupomResult({ ok: false, titulo: 'Emissão desligada', msg: 'Ligue a emissão fiscal em Configurações → Fiscal (o botão "Ativar emissão") antes de emitir o cupom.' })
      return
    }
    setEmitindoCupom(venda.id)
    try {
      const res = await fetch('/api/fiscal/emitir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendaId: venda.id }),
      })
      const d = await res.json()
      if (d.ok && (d.status === 'autorizado' || d.status === 'processando')) {
        const url = d.url_danfe ?? null
        setNotas(n => ({ ...n, [venda.id]: { status: d.status, numero: d.numero ?? null, url_danfe: url, mensagem: null } }))
        setCupomResult(d.status === 'autorizado'
          ? { ok: true, titulo: 'Cupom emitido! 🎉', msg: `Cupom nº ${d.numero ?? ''} autorizado pela SEFAZ.`, url }
          : { ok: true, titulo: 'Cupom em processamento', msg: 'A SEFAZ ainda está autorizando. Em instantes atualize a página pra ver o cupom.', url })
      } else {
        const msg = typeof d.mensagem === 'string' ? d.mensagem
          : d.mensagem ? JSON.stringify(d.mensagem)
          : d.erro ?? 'Não consegui emitir o cupom.'
        setNotas(n => ({ ...n, [venda.id]: { status: 'erro', numero: null, url_danfe: null, mensagem: String(msg) } }))
        setCupomResult({ ok: false, titulo: 'Não deu pra emitir', msg: String(msg) })
      }
    } catch {
      setCupomResult({ ok: false, titulo: 'Erro de conexão', msg: 'Não consegui falar com o servidor. Tente de novo.' })
    } finally {
      setEmitindoCupom(null)
    }
  }

  async function cancelarCupom(venda: Venda) {
    setConfirmCancelCupom(null)
    setCancelandoCupom(venda.id)
    try {
      const res = await fetch('/api/fiscal/cancelar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendaId: venda.id }),
      })
      const d = await res.json()
      if (d.ok) {
        setNotas(n => ({ ...n, [venda.id]: { ...(n[venda.id] ?? { numero: null, url_danfe: null }), status: 'cancelado', mensagem: 'Cancelado' } }))
        setCupomResult({ ok: true, titulo: 'Cupom cancelado', msg: 'O cupom foi cancelado na SEFAZ.' })
      } else {
        const msg = typeof d.mensagem === 'string' ? d.mensagem : d.mensagem ? JSON.stringify(d.mensagem) : d.erro ?? 'Não consegui cancelar.'
        setCupomResult({ ok: false, titulo: 'Não deu pra cancelar', msg: String(msg) })
      }
    } catch {
      setCupomResult({ ok: false, titulo: 'Erro de conexão', msg: 'Não consegui falar com o servidor. Tente de novo.' })
    } finally {
      setCancelandoCupom(null)
    }
  }

  /* Link pra mandar o cupom no WhatsApp do cliente (dono confere e envia).
     Só quando há cupom autorizado com DANFE e o cliente tem telefone. */
  function linkWhatsCupom(venda: Venda): string | null {
    const nota = notas[venda.id]
    if (!nota?.url_danfe || nota.status !== 'autorizado') return null
    const cli = venda.cliente_id ? clientes.find(c => c.id === venda.cliente_id) : null
    const tel = (cli?.telefone ?? '').replace(/\D/g, '')
    if (tel.length < 10) return null
    const num = tel.startsWith('55') ? tel : `55${tel}`
    const msg = `Olá! Segue o cupom fiscal da sua compra: ${nota.url_danfe}`
    return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`
  }

  /* ── Derived ── */

  const now = new Date(`${TODAY}T12:00:00Z`) // dia da loja, sem virar à noite pelo UTC

  function getDateRange(): { start: string; end: string } | null {
    const todayStr = TODAY
    if (filtro === 'hoje') return { start: todayStr, end: todayStr }
    if (filtro === 'semana') {
      const base = new Date(`${todayStr}T12:00:00Z`)
      const day = base.getUTCDay()
      const diff = day === 0 ? -6 : 1 - day
      base.setUTCDate(base.getUTCDate() + diff)
      return { start: base.toISOString().split('T')[0], end: todayStr }
    }
    if (filtro === 'mes') {
      return { start: `${todayStr.slice(0, 7)}-01`, end: todayStr }
    }
    if (filtro === 'custom' && customStart) {
      return { start: customStart, end: customEnd || todayStr }
    }
    return null
  }

  function periodLabel(): string {
    const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']
    if (filtro === 'hoje') return `Hoje · ${now.getUTCDate()} de ${MESES[now.getUTCMonth()]}`
    if (filtro === 'semana') {
      const r = getDateRange()
      return r ? `Esta semana · ${formatDate(r.start)} – ${formatDate(r.end)}` : 'Esta semana'
    }
    if (filtro === 'mes') return `${MESES[now.getUTCMonth()]} de ${now.getUTCFullYear()}`
    if (filtro === 'custom' && customStart) {
      return customEnd ? `${formatDate(customStart)} – ${formatDate(customEnd)}` : `A partir de ${formatDate(customStart)}`
    }
    return ''
  }

  const vendasCaixa = caixa ? vendas.filter(v => v.caixa_id === caixa.id) : []
  const resumoCaixa = calcResumo(vendasCaixa)
  const totalCaixa = vendasCaixa.reduce((s, v) => s + Number(v.valor), 0)
  const dinheiroEmCaixa = resumoCaixa['dinheiro'] || 0
  const valorEsperadoCaixa = caixa ? caixa.troco_inicial + dinheiroEmCaixa : 0
  const contadoNum = parseFloat(valorContado) || 0
  const diferencaCaixa = valorContado !== '' ? contadoNum - valorEsperadoCaixa : null

  const dateRange = getDateRange()
  const vendasPeriodo = dateRange
    ? vendas.filter(v => { const d = v.data_venda.slice(0, 10); return d >= dateRange.start && d <= dateRange.end })
    : vendas

  const filtered = vendasPeriodo
    .filter(v => v.cliente_nome.toLowerCase().includes(search.toLowerCase()))
    .filter(v => !soViaTerny || (v.cliente_id && origemLeadPorCliente[v.cliente_id]))
  const totalReceita = vendasPeriodo.reduce((s, v) => s + Number(v.valor), 0)
  const ticketMedio = vendasPeriodo.length > 0 ? totalReceita / vendasPeriodo.length : 0
  const totalAReceber = somaAReceber(crediarios)

  /* ── Render ─────────────────────────────────────────────── */

  return (
    <div className="min-h-screen bg-[#09090b] text-white">
      <main className="max-w-6xl mx-auto px-6 py-8">

        {/* Title + action */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold">Vendas</h1>
            <p className="text-zinc-500 text-sm mt-0.5">{vendasPeriodo.length} venda{vendasPeriodo.length !== 1 ? 's' : ''} no período</p>
          </div>
          <div className="flex items-center gap-2">
            <input ref={csvInput} type="file" accept=".csv" className="hidden" onChange={handleCSVChange} />
            <button
              onClick={() => csvInput.current?.click()}
              className="flex items-center gap-2 text-sm text-zinc-300 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 rounded-lg px-4 py-2 transition cursor-pointer"
            >
              <IconUpload /> Importar CSV
            </button>
            <button
              onClick={() => setShowTroca(true)}
              className="flex items-center gap-2 text-sm font-semibold text-zinc-200 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 rounded-lg px-4 py-2 transition cursor-pointer"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
              Troca
            </button>
            <button
              onClick={openNew}
              onTouchEnd={(e) => { e.preventDefault(); openNew() }}
              className="flex items-center gap-2 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] rounded-lg px-4 py-2 transition cursor-pointer shadow-lg shadow-[#C79A54]/20"
            >
              <IconPlus /> Nova Venda
            </button>
          </div>
        </div>

        {/* Caixa status bar */}
        <div className={`rounded-2xl border p-4 mb-5 flex items-center justify-between gap-4 ${
          caixa ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-red-500/5 border-red-500/20'
        }`}>
          <div className="flex items-center gap-3">
            <span className={`w-2 h-2 rounded-full shrink-0 ${caixa ? 'bg-emerald-400 animate-pulse' : 'bg-red-400'}`} />
            {caixa ? (
              <div>
                <p className="text-sm font-semibold text-emerald-400">Caixa aberto</p>
                <p className="text-xs text-zinc-500">
                  Desde {new Date(caixa.data_abertura).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  {caixa.troco_inicial > 0 && ` · Troco: ${formatBRL(caixa.troco_inicial)}`}
                  {vendasCaixa.length > 0 && ` · ${vendasCaixa.length} venda${vendasCaixa.length !== 1 ? 's' : ''} · ${formatBRL(totalCaixa)}`}
                </p>
              </div>
            ) : (
              <div>
                <p className="text-sm font-semibold text-red-400">Caixa fechado</p>
                <p className="text-xs text-zinc-500">Abra o caixa para registrar vendas</p>
              </div>
            )}
          </div>
          {caixa ? (
            <button
              onClick={() => { setValorContado(''); setShowFecharCaixa(true) }}
              className="shrink-0 text-sm font-medium text-zinc-300 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 hover:border-zinc-500 rounded-xl px-4 py-2 transition cursor-pointer"
            >
              Encerrar dia
            </button>
          ) : (
            <button
              onClick={handleAbrirCaixa}
              disabled={caixaLoading}
              className="shrink-0 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-60 rounded-xl px-4 py-2 transition cursor-pointer"
            >
              {caixaLoading ? 'Abrindo...' : 'Abrir'}
            </button>
          )}
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2 mb-5">
          {([
            { key: 'hoje'   as Filtro, label: 'Hoje' },
            { key: 'semana' as Filtro, label: 'Esta semana' },
            { key: 'mes'    as Filtro, label: 'Este mês' },
          ]).map(({ key, label }) => (
            <button
              key={key}
              onClick={() => { setFiltro(key); setCustomStart(''); setCustomEnd('') }}
              className={`text-sm px-3.5 py-1.5 rounded-lg font-medium transition cursor-pointer ${
                filtro === key
                  ? 'bg-[#C79A54] text-[#16151A]'
                  : 'text-zinc-400 bg-zinc-800 hover:text-white border border-zinc-700 hover:border-zinc-500'
              }`}
            >
              {label}
            </button>
          ))}
          <span className="text-zinc-700 hidden sm:block select-none">|</span>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={customStart}
              onChange={e => { setCustomStart(e.target.value); setFiltro('custom') }}
              className="bg-zinc-800 border border-zinc-700 text-white text-sm rounded-lg px-3 py-1.5 outline-none focus:border-[#C79A54] transition [color-scheme:dark]"
            />
            <span className="text-zinc-500 text-sm">–</span>
            <input
              type="date"
              value={customEnd}
              onChange={e => { setCustomEnd(e.target.value); setFiltro('custom') }}
              className="bg-zinc-800 border border-zinc-700 text-white text-sm rounded-lg px-3 py-1.5 outline-none focus:border-[#C79A54] transition [color-scheme:dark]"
            />
            {filtro === 'custom' && (customStart || customEnd) && (
              <button
                onClick={() => { setFiltro('mes'); setCustomStart(''); setCustomEnd('') }}
                className="text-xs text-zinc-500 hover:text-zinc-300 transition cursor-pointer"
              >
                Limpar
              </button>
            )}
          </div>
          <button
            onClick={() => setSoViaTerny(v => !v)}
            className={`text-sm px-3.5 py-1.5 rounded-lg font-medium transition cursor-pointer ${
              soViaTerny ? 'bg-[#C79A54] text-[#16151A]' : 'text-zinc-400 bg-zinc-800 hover:text-white border border-zinc-700 hover:border-zinc-500'
            }`}
          >
            🤖 Só via Terny
          </button>
        </div>

        {/* Stats */}
        <div className="mb-2">
          <p className="text-xs font-medium text-zinc-500">{periodLabel()}</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          <StatCard label="Vendas" value={String(vendasPeriodo.length)} />
          <StatCard label="Total vendido" value={formatBRL(totalReceita)} />
          <StatCard label="Ticket médio" value={vendasPeriodo.length > 0 ? formatBRL(ticketMedio) : '—'} />
          <StatCard label="A receber" value={totalAReceber > 0 ? formatBRL(totalAReceber) : '—'} />
        </div>

        {/* Toast */}
        {toast && (
          <div className={`mb-5 flex items-center gap-2 text-sm rounded-lg px-4 py-2.5 border ${
            toast.type === 'success'
              ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
              : 'text-red-400 bg-red-500/10 border-red-500/20'
          }`}>
            {toast.type === 'success' ? <IconCheck size={15}/> : <IconX size={15}/>}
            {toast.msg}
          </div>
        )}

        {/* Resultado da emissão do cupom */}
        {cupomResult && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={() => setCupomResult(null)}>
            <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
              <div className={`w-11 h-11 rounded-xl flex items-center justify-center mb-3 ${cupomResult.ok ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
                {cupomResult.ok ? <IconReceipt size={22}/> : <IconX size={22}/>}
              </div>
              <h3 className="text-lg font-semibold text-white">{cupomResult.titulo}</h3>
              <p className="text-sm text-zinc-400 mt-1.5 leading-relaxed break-words">{cupomResult.msg}</p>
              <div className="flex items-center gap-2 mt-5">
                {cupomResult.url && (
                  <a href={cupomResult.url} target="_blank" rel="noopener noreferrer" className="flex-1 text-center text-sm font-semibold bg-[#C79A54] hover:bg-[#B98C46] text-[#16151A] rounded-lg px-4 py-2.5 transition">Imprimir cupom</a>
                )}
                <button onClick={() => setCupomResult(null)} className={`${cupomResult.url ? '' : 'flex-1'} text-sm text-zinc-300 hover:text-white bg-zinc-800 hover:bg-zinc-700 rounded-lg px-4 py-2.5 transition`}>Fechar</button>
              </div>
            </div>
          </div>
        )}

        {/* Modal de NF-e (modelo 55) */}
        {nfeVenda && (
          <NfeModal
            vendaId={nfeVenda.id}
            clienteNome={nfeVenda.cliente_nome}
            onClose={() => setNfeVenda(null)}
            onResultado={(r, vid) => {
              if (r.ok) setNotas(n => ({ ...n, [vid]: { status: r.url ? 'autorizado' : 'processando', numero: null, url_danfe: r.url ?? null, mensagem: null } }))
              setCupomResult(r)
            }}
          />
        )}

        {/* Cadastro rápido de cliente */}
        {cadastrandoCli && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={() => setCadastrandoCli(false)}>
            <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
              <h3 className="text-lg font-semibold text-white">Cadastrar cliente</h3>
              <p className="text-xs text-zinc-500 mt-1 mb-4">Salva na sua lista de clientes e já entra nesta venda.</p>
              <label className="block text-xs font-medium text-zinc-400 mb-1">Nome</label>
              <input value={novoCliNome} onChange={e => setNovoCliNome(e.target.value)} autoFocus className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#C79A54] mb-3" />
              <label className="block text-xs font-medium text-zinc-400 mb-1">Telefone (WhatsApp) <span className="text-zinc-600">opcional</span></label>
              <input value={novoCliTel} onChange={e => setNovoCliTel(e.target.value)} inputMode="numeric" placeholder="(62) 99999-9999" className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-[#C79A54]" />
              <div className="flex gap-2 mt-5">
                <button onClick={() => setCadastrandoCli(false)} className="flex-1 text-sm text-zinc-300 bg-zinc-800 hover:bg-zinc-700 rounded-lg py-2.5 transition">Cancelar</button>
                <button onClick={cadastrarClienteRapido} disabled={salvandoCli} className="flex-1 text-sm font-semibold bg-[#C79A54] hover:bg-[#B98C46] disabled:opacity-60 text-[#16151A] rounded-lg py-2.5 transition">{salvandoCli ? 'Salvando…' : 'Salvar e usar'}</button>
              </div>
            </div>
          </div>
        )}

        {/* Cadastro rápido de produto no estoque */}
        {cadastrandoProd && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={() => setCadastrandoProd(false)}>
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
              <h3 className="text-lg font-semibold text-white">Cadastrar produto no estoque</h3>
              <p className="text-xs text-zinc-500 mt-1 mb-4">Salva no estoque e já entra nesta venda (1 unidade).</p>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">Nome</label>
                  <input value={prodNome} onChange={e => setProdNome(e.target.value)} autoFocus className={INPUT} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">Marca</label>
                    <input list="vc-marcas-estoque" value={prodMarca} onChange={e => setProdMarca(e.target.value)} placeholder="Ex: Aramis" className={INPUT} />
                    <datalist id="vc-marcas-estoque">
                      {[...new Set(estoqueItems.map(i => i.marca).filter(Boolean))].map(m => <option key={m as string} value={m as string} />)}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">Categoria</label>
                    <select value={prodCategoria} onChange={e => setProdCategoria(e.target.value)} className={INPUT}>
                      <option value="">—</option>
                      {['camiseta','polo','camisa','regata','blusa','calca','bermuda','tenis','chinelo','cueca','meia','bone','acessorios'].map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">Preço venda</label>
                    <input value={prodPrecoVenda} onChange={e => setProdPrecoVenda(e.target.value)} inputMode="decimal" placeholder="0,00" className={INPUT} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">Preço custo</label>
                    <input value={prodPrecoCusto} onChange={e => setProdPrecoCusto(e.target.value)} inputMode="decimal" placeholder="opcional" className={INPUT} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">Qtd estoque</label>
                    <input value={prodQtd} onChange={e => setProdQtd(e.target.value)} inputMode="numeric" className={INPUT} />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">Tamanho <span className="text-zinc-600">(opcional)</span></label>
                  <input value={prodTamanho} onChange={e => setProdTamanho(e.target.value)} placeholder="Ex: G, 42" className={INPUT} />
                </div>
              </div>
              <div className="flex gap-2 mt-5">
                <button onClick={() => setCadastrandoProd(false)} className="flex-1 text-sm text-zinc-300 bg-zinc-800 hover:bg-zinc-700 rounded-lg py-2.5 transition">Cancelar</button>
                <button onClick={cadastrarProdutoRapido} disabled={salvandoProd} className="flex-1 text-sm font-semibold bg-[#C79A54] hover:bg-[#B98C46] disabled:opacity-60 text-[#16151A] rounded-lg py-2.5 transition">{salvandoProd ? 'Salvando…' : 'Salvar e vender'}</button>
              </div>
            </div>
          </div>
        )}

        {/* Search */}
        <div className="mb-5">
          <div className="relative w-full sm:w-72">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"><IconSearch /></span>
            <input
              type="text"
              placeholder="Buscar por cliente..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-800 text-white placeholder-zinc-500 rounded-lg pl-9 pr-4 py-2 text-sm outline-none focus:border-[#C79A54] transition"
            />
          </div>
        </div>

        {/* Table / Empty */}
        {filtered.length === 0 ? (
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-16 flex flex-col items-center gap-3 text-center">
            <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-zinc-500">
                <line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
              </svg>
            </div>
            {search ? (
              <>
                <p className="font-medium text-zinc-300">Nenhuma venda para &quot;{search}&quot;</p>
                <button onClick={() => setSearch('')} className="text-sm text-[#C79A54] hover:text-[#E0B36A] transition">Limpar busca</button>
              </>
            ) : vendasPeriodo.length === 0 && vendas.length > 0 ? (
              <>
                <p className="font-medium text-zinc-300">Sem vendas neste período</p>
                <p className="text-zinc-500 text-sm">{periodLabel()}</p>
                <button onClick={() => { setFiltro('mes'); setCustomStart(''); setCustomEnd('') }} className="text-sm text-[#C79A54] hover:text-[#E0B36A] transition cursor-pointer">
                  Ver mês atual
                </button>
              </>
            ) : (
              <>
                <p className="font-medium text-zinc-300">Nenhuma venda ainda</p>
                <p className="text-zinc-500 text-sm">Registre a primeira venda do seu negócio.</p>
                <button onClick={openNew} className="mt-2 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] rounded-lg px-5 py-2 transition cursor-pointer">
                  Nova Venda
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-800">
                    {['Cliente', 'Valor', 'Data', 'Pagamento', 'Produtos', ''].map(h => (
                      <th key={h} className={`text-xs font-semibold text-zinc-500 uppercase tracking-wider px-4 py-3 ${h === '' ? '' : 'text-left'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {filtered.map(v => {
                    const prods = parseProdutos(v.produtos)
                    const extras = prods.length - 1
                    const prodLabel = prods.length === 0 ? null
                      : prods.length === 1 ? prods[0].nome
                      : `${prods[0].nome} +${extras} ${extras === 1 ? 'item' : 'itens'}`
                    return (
                      <tr key={v.id} className="hover:bg-white/[0.025] transition group">
                        <td className="px-4 py-3 font-medium whitespace-nowrap">
                          <span className="flex items-center gap-2">
                            <span className="w-7 h-7 rounded-full bg-[#C79A54]/20 text-[#E0B36A] flex items-center justify-center text-xs font-bold shrink-0">
                              {v.cliente_nome.charAt(0).toUpperCase()}
                            </span>
                            {v.cliente_nome}
                            {v.cliente_id && origemLeadPorCliente[v.cliente_id] && (
                              <span title={`via Terny — ${origemLeadPorCliente[v.cliente_id]}`} className="text-[10px] font-semibold text-[#E0B36A] bg-[#C79A54]/15 rounded px-1.5 py-0.5 shrink-0">
                                🤖 {origemLeadLabel(origemLeadPorCliente[v.cliente_id])}
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-emerald-400 whitespace-nowrap">{formatBRL(Number(v.valor))}</td>
                        <td className="px-4 py-3 text-zinc-400 whitespace-nowrap">{formatDate(v.data_venda)}</td>
                        <td className="px-4 py-3 text-zinc-400 whitespace-nowrap text-xs">
                          {v.forma_pagamento ? (
                            <span className="bg-zinc-800 px-2 py-0.5 rounded-md">{labelPagamento(v.forma_pagamento)}</span>
                          ) : <span className="text-zinc-700">—</span>}
                        </td>
                        <td className="px-4 py-3 text-zinc-400">
                          {prodLabel
                            ? <span className="flex items-center gap-1.5"><IconPackage />{prodLabel}</span>
                            : <span className="text-zinc-700">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1 h-6">
                            {confirmDelete === v.id ? (
                              <>
                                <span className="text-xs text-zinc-400 mr-1 whitespace-nowrap">Excluir?</span>
                                <button onClick={() => handleDelete(v.id)} disabled={deleting === v.id} className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer disabled:opacity-50"><IconCheck /></button>
                                <button onClick={() => setConfirmDelete(null)} className="p-1.5 text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 rounded-lg transition cursor-pointer"><IconX size={14}/></button>
                              </>
                            ) : (
                              <>
                                {(() => {
                                  const nota = notas[v.id]
                                  if (confirmCancelCupom === v.id) {
                                    return (
                                      <>
                                        <span className="text-xs text-zinc-400 mr-1 whitespace-nowrap">Cancelar cupom?</span>
                                        <button onClick={() => cancelarCupom(v)} className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer"><IconCheck /></button>
                                        <button onClick={() => setConfirmCancelCupom(null)} className="p-1.5 text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 rounded-lg transition cursor-pointer"><IconX size={14}/></button>
                                      </>
                                    )
                                  }
                                  if (emitindoCupom === v.id || cancelandoCupom === v.id) {
                                    return <span className="p-1.5 text-[#C79A54] flex items-center"><span className="w-4 h-4 border-2 border-[#C79A54] border-t-transparent rounded-full animate-spin" /></span>
                                  }
                                  if (nota?.status === 'autorizado') {
                                    return (
                                      <>
                                        {nota.url_danfe
                                          ? <a href={nota.url_danfe} target="_blank" rel="noopener noreferrer" title={`Cupom nº ${nota.numero ?? ''} — abrir/imprimir`} className="p-1.5 text-emerald-400 hover:bg-emerald-500/10 rounded-lg transition cursor-pointer flex items-center"><IconReceipt /></a>
                                          : <span title={`Cupom nº ${nota.numero ?? ''} emitido`} className="p-1.5 text-emerald-400 flex items-center"><IconReceipt /></span>}
                                        {(() => { const l = linkWhatsCupom(v); return l
                                          ? <a href={l} target="_blank" rel="noopener noreferrer" title="Enviar cupom no WhatsApp do cliente" className="p-1.5 text-[#25D366] hover:bg-[#25D366]/10 rounded-lg transition cursor-pointer flex items-center"><IconWhats /></a>
                                          : null })()}
                                        <button onClick={() => setConfirmCancelCupom(v.id)} title="Cancelar cupom" className="p-1.5 text-zinc-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer"><IconX size={14}/></button>
                                      </>
                                    )
                                  }
                                  if (nota?.status === 'cancelado') {
                                    return <span title="Cupom cancelado" className="p-1.5 text-zinc-600 flex items-center"><IconReceipt /></span>
                                  }
                                  return (
                                    <button
                                      onClick={() => emitirCupom(v)}
                                      title={nota?.status === 'erro' ? `Falhou: ${nota.mensagem ?? ''} — tentar de novo` : 'Emitir cupom fiscal (NFC-e)'}
                                      className={`p-1.5 rounded-lg transition cursor-pointer ${nota?.status === 'erro' ? 'text-amber-400 hover:bg-amber-500/10' : 'text-zinc-500 hover:text-[#E0B36A] hover:bg-[#C79A54]/10'}`}
                                    >
                                      <IconReceipt />
                                    </button>
                                  )
                                })()}
                                {fiscalAtivo && <button onClick={() => setNfeVenda(v)} title="Emitir NF-e (modelo 55)" className="p-1.5 text-zinc-500 hover:text-[#E0B36A] hover:bg-[#C79A54]/10 rounded-lg transition cursor-pointer opacity-0 group-hover:opacity-100"><IconFileText /></button>}
                                <button onClick={() => openEdit(v)} className="p-1.5 text-zinc-500 hover:text-white hover:bg-zinc-800 rounded-lg transition cursor-pointer opacity-0 group-hover:opacity-100"><IconEdit /></button>
                                <button onClick={() => setConfirmDelete(v.id)} className="p-1.5 text-zinc-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer opacity-0 group-hover:opacity-100"><IconTrash /></button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <p className="text-xs text-zinc-700 mt-4 font-mono">
          CSV: cliente_nome, valor, data_venda, produtos &nbsp;·&nbsp; produtos: <span className="text-zinc-600">nome1:qtd1;nome2:qtd2</span>
        </p>

        {/* Crediário em aberto */}
        {crediarios.length > 0 && (
          <div className="mt-8">
            <button
              onClick={() => setShowCrediarioSection(v => !v)}
              className="flex items-center gap-2 text-sm font-semibold text-zinc-500 hover:text-zinc-300 transition cursor-pointer mb-3"
            >
              <span className={`text-xs transition-transform duration-200 inline-block ${showCrediarioSection ? 'rotate-180' : ''}`}>▼</span>
              Crediário em Aberto ({crediarios.length}) &nbsp;·&nbsp; <span className="text-amber-400">{formatBRL(totalAReceber)}</span>
            </button>
            {showCrediarioSection && (
              <div className="flex flex-col gap-4">
                {crediarios.map(cr => {
                  const pagos = cr.parcelas_crediario.filter(p => p.pago).length
                  const restante = saldoCrediario(cr)
                  return (
                    <div key={cr.id} className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden">
                      <div className="flex items-center justify-between px-5 py-3 border-b border-zinc-800">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-300 flex items-center justify-center text-xs font-bold shrink-0">
                            {cr.cliente_nome.charAt(0).toUpperCase()}
                          </span>
                          <div>
                            <p className="text-sm font-semibold">{cr.cliente_nome}</p>
                            <p className="text-xs text-zinc-500">
                              Total: {formatBRL(cr.valor_total)}
                              {cr.valor_entrada > 0 && ` · Entrada: ${formatBRL(cr.valor_entrada)}`}
                              {' '}· {pagos}/{cr.num_parcelas} parcelas pagas
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <p className="text-sm font-bold text-amber-400">{formatBRL(restante)}</p>
                            <p className="text-xs text-zinc-500">a receber</p>
                          </div>
                          {confirmDelCr === cr.id ? (
                            <span className="flex items-center gap-1">
                              <span className="text-xs text-zinc-400 whitespace-nowrap">Remover?</span>
                              <button onClick={() => handleDeleteCrediario(cr.id)} disabled={deletingCr === cr.id} className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer disabled:opacity-50"><IconCheck /></button>
                              <button onClick={() => setConfirmDelCr(null)} className="p-1.5 text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 rounded-lg transition cursor-pointer"><IconX size={14}/></button>
                            </span>
                          ) : (
                            <button onClick={() => setConfirmDelCr(cr.id)} title="Remover crediário" className="p-1.5 text-zinc-600 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer"><IconTrash /></button>
                          )}
                        </div>
                      </div>
                      <div className="divide-y divide-zinc-800/60">
                        {[...cr.parcelas_crediario].sort((a, b) => a.numero - b.numero).map(p => {
                          const abrindo = pagandoParcela?.parcelaId === p.id
                          const saldo = saldoParcela(p)
                          const jaPago = pagoParcela(p)
                          return (
                            <div key={p.id} className={p.pago ? 'opacity-40' : ''}>
                              <div className="flex items-center justify-between px-5 py-3">
                                <div>
                                  <p className="text-sm font-medium">
                                    Parcela {p.numero}/{cr.num_parcelas} &nbsp;·&nbsp; {formatBRL(p.valor)}
                                    {!p.pago && jaPago > 0 && (
                                      <span className="text-xs text-emerald-400"> · já pagou {formatBRL(jaPago)}, falta {formatBRL(saldo)}</span>
                                    )}
                                  </p>
                                  <p className={`text-xs mt-0.5 ${
                                    p.pago ? 'text-emerald-400' :
                                    p.data_vencimento < TODAY ? 'text-red-400' : 'text-zinc-500'
                                  }`}>
                                    {p.pago
                                      ? `Paga em ${formatDate(p.data_pagamento ?? p.data_vencimento)}`
                                      : p.data_vencimento < TODAY
                                        ? `Venceu em ${formatDate(p.data_vencimento)} — atrasada`
                                        : `Vence em ${formatDate(p.data_vencimento)}`
                                    }
                                  </p>
                                </div>
                                {!p.pago && !abrindo && (
                                  <button
                                    onClick={() => setPagandoParcela({ crediarioId: cr.id, parcelaId: p.id })}
                                    className="text-xs font-semibold text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-lg px-3 py-1.5 transition cursor-pointer shrink-0"
                                  >
                                    Receber
                                  </button>
                                )}
                                {p.pago && (
                                  <span className="flex items-center gap-1.5 text-xs text-emerald-500">
                                    <IconCheck size={12} /> Pago
                                  </span>
                                )}
                              </div>
                              {abrindo && (
                                <div className="px-5 pb-4">
                                  <ReceberParcelaForm
                                    saldoParcela={saldo}
                                    saldoCrediario={restante}
                                    onCancel={() => setPagandoParcela(null)}
                                    onConfirm={dados => handleReceberParcela(cr.id, p.id, dados)}
                                  />
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                      <HistoricoPagamentos
                        pagamentos={pagamentosCrediario.filter(pg => pg.crediario_id === cr.id)}
                        onEstornar={handleEstornarPagamento}
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* Histórico de caixas */}
        {historicoList.length > 0 && (
          <div className="mt-8">
            <button
              onClick={() => setShowHistorico(v => !v)}
              className="flex items-center gap-2 text-sm font-semibold text-zinc-500 hover:text-zinc-300 transition cursor-pointer mb-3"
            >
              <span className={`text-xs transition-transform duration-200 inline-block ${showHistorico ? 'rotate-180' : ''}`}>▼</span>
              Histórico de Caixas ({historicoList.length})
            </button>
            {showHistorico && (
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden">
                {historicoList.map((c, i) => {
                  const abertura = new Date(c.data_abertura)
                  const fechamento = c.data_fechamento ? new Date(c.data_fechamento) : null
                  return (
                    <div key={c.id} className={`px-5 py-4 flex items-start justify-between gap-4 ${i < historicoList.length - 1 ? 'border-b border-zinc-800' : ''}`}>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {abertura.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                          {fechamento && (
                            <span className="text-zinc-500 ml-2 text-xs">
                              {abertura.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} – {fechamento.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </p>
                        {c.resumo_pagamentos && (
                          <p className="text-xs text-zinc-500 mt-0.5 truncate">
                            {Object.entries(c.resumo_pagamentos)
                              .map(([k, v]) => `${METODO_LABEL[k] ?? k}: ${formatBRL(v as number)}`)
                              .join(' · ')}
                          </p>
                        )}
                        {c.troco_inicial > 0 && (
                          <p className="text-xs text-zinc-600 mt-0.5">Troco inicial: {formatBRL(c.troco_inicial)}</p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold text-emerald-400">{formatBRL(c.total_vendas ?? 0)}</p>
                        {c.diferenca !== null && (
                          <p className={`text-xs font-medium mt-0.5 ${
                            Math.abs(c.diferenca) < 0.01 ? 'text-zinc-500'
                            : c.diferenca > 0 ? 'text-emerald-400'
                            : 'text-red-400'
                          }`}>
                            {c.diferenca > 0.005 ? '+' : ''}{formatBRL(c.diferenca)}
                            {' '}{Math.abs(c.diferenca) < 0.01 ? '(conferido)' : c.diferenca > 0 ? '(sobra)' : '(falta)'}
                          </p>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ── Modal de Troca ──────────────────────────────────── */}
      {showTroca && (
        <TrocaModal
          estoqueItems={estoqueItems}
          fotoMap={fotoMap}
          clientes={clientes}
          saving={saving}
          onClose={() => setShowTroca(false)}
          onConfirmar={confirmarTroca}
        />
      )}

      {/* ── Drawer ──────────────────────────────────────────── */}
      {drawer && (
        <div className="fixed inset-0 z-[200] flex items-end sm:items-stretch sm:justify-end">
          <div className="absolute inset-0 bg-black/60" onClick={closeDrawer} />
          <div className="relative w-full sm:max-w-md bg-zinc-900 border-t border-zinc-800 sm:border-t-0 sm:border-l rounded-t-2xl sm:rounded-none h-[94vh] sm:h-full flex flex-col shadow-2xl overflow-hidden">

            {/* Drawer header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 shrink-0">
              <h2 className="font-semibold text-lg">{editing ? 'Editar Venda' : 'Nova Venda'}</h2>
              <button onClick={closeDrawer} className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition cursor-pointer"><IconX /></button>
            </div>

            {/* Drawer body */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-6 flex flex-col gap-5">

              {/* 1. PRODUTOS */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between mb-0.5">
                  <span className="text-sm font-semibold text-zinc-200 flex items-center gap-1.5">
                    <IconPackage /> Produtos
                  </span>
                  {totalSugerido != null && (
                    <span className="text-sm font-bold text-emerald-400">{formatBRL(totalSugerido)}</span>
                  )}
                </div>

                {/* Barra de busca */}
                <div className="relative">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      ref={productSearchRef}
                      value={productSearch}
                      onChange={e => { setProductSearch(e.target.value); setProductDropdown(true) }}
                      onFocus={() => setProductDropdown(true)}
                      onBlur={() => setTimeout(() => setProductDropdown(false), 200)}
                      placeholder="Buscar e adicionar produto..."
                      className="flex-1 bg-zinc-900 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#C79A54] transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowScanner(true)}
                      className="p-2 bg-zinc-900 border border-zinc-700 text-[#C79A54] hover:bg-zinc-800 rounded-lg transition cursor-pointer shrink-0"
                      title="Escanear etiqueta"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/>
                        <path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>
                        <line x1="7" y1="12" x2="7" y2="12.01"/><line x1="12" y1="8" x2="12" y2="16"/>
                        <line x1="17" y1="12" x2="17" y2="12.01"/>
                      </svg>
                    </button>
                  </div>
                  {productDropdown && productSearch.length >= 1 && (
                    <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-zinc-800 border border-zinc-700 rounded-xl shadow-xl overflow-hidden max-h-[70vh] overflow-y-auto">
                      {produtosAgrupados.length > 0 ? (
                        produtosAgrupados.map(prod => {
                          const nomes = produtosAgrupados.map(p => p.nome)
                          const comuns = palavrasComunsComVizinho(prod.nome, nomes)
                          const palavrasNome = prod.nome.split(' ')
                          const nomeComum = comuns >= 2 ? palavrasNome.slice(0, comuns).join(' ') + ' ' : ''
                          const nomeDiferente = comuns >= 2 ? palavrasNome.slice(comuns).join(' ') : prod.nome
                          const codigo = prod.codigo_produto || prod.codigo_barras
                          const unica = prod._tamanhos.length <= 1
                          return (
                            <div key={prod.id} className="border-b border-zinc-700/60 last:border-b-0">
                              <div
                                onMouseDown={unica ? () => addFromSearch({ ...prod, _tamanho: prod._tamanhos[0]?.tamanho ?? null }) : undefined}
                                className={`w-full text-left px-3 py-2.5 flex items-start gap-2.5 ${unica ? 'hover:bg-[#C79A54]/20 transition cursor-pointer' : ''}`}
                              >
                                <div className="w-11 h-11 rounded-lg bg-zinc-900 border border-zinc-700 overflow-hidden shrink-0 flex items-center justify-center">
                                  {fotoMap[prod.id]
                                    ? <img src={fotoMap[prod.id]} alt="" className="w-full h-full object-cover" />
                                    : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="text-zinc-600"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-zinc-200 text-sm leading-snug break-words">
                                    {nomeComum}<span className="font-semibold text-[#E0B36A]">{nomeDiferente}</span>
                                  </p>
                                  <p className="text-xs text-zinc-500 mt-0.5 break-words">
                                    {[prod.marca, corEmPortugues(prod.cor)].filter(Boolean).join(' · ')}
                                    {codigo && <span className="font-mono"> · ref {codigo}</span>}
                                  </p>
                                </div>
                                {unica && precoEfetivo(prod) != null && (
                                  <span className="text-emerald-400 text-xs shrink-0 mt-0.5">{formatBRL(precoEfetivo(prod)!)}</span>
                                )}
                              </div>
                              {!unica && (
                                <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2.5 -mt-1">
                                  {prod._tamanhos.map(t => (
                                    <button
                                      key={t.tamanho}
                                      type="button"
                                      onMouseDown={() => addFromSearch({ ...prod, _tamanho: t.tamanho })}
                                      className="px-3 py-2 bg-[#C79A54]/15 hover:bg-[#C79A54]/30 border border-[#C79A54]/30 text-[#E0B36A] rounded-lg text-xs font-semibold transition"
                                    >
                                      {t.tamanho} <span className="text-zinc-500 font-normal">({t.qtd})</span>
                                    </button>
                                  ))}
                                  {precoEfetivo(prod) != null && (
                                    <span className="ml-auto text-emerald-400 text-xs">{formatBRL(precoEfetivo(prod)!)}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })
                      ) : null}
                      {/* Adicionar produto fora do estoque (texto livre) */}
                      <button
                        type="button"
                        onMouseDown={addProdutoLivre}
                        className={`w-full text-left px-3 py-2.5 text-sm hover:bg-[#C79A54]/20 transition flex items-center gap-2.5 ${produtosAgrupados.length > 0 ? 'border-t border-zinc-700/60' : ''}`}
                      >
                        <div className="w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-700 shrink-0 flex items-center justify-center text-[#E0B36A] text-lg">+</div>
                        <div className="flex-1 min-w-0">
                          <p className="text-zinc-200 text-sm truncate">Adicionar &ldquo;{productSearch}&rdquo;</p>
                          <p className="text-xs text-zinc-500">só nesta venda (fora do estoque, digita o preço)</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onMouseDown={abrirCadastroProduto}
                        className="w-full text-left px-3 py-2.5 text-sm hover:bg-[#C79A54]/20 transition flex items-center gap-2.5 border-t border-zinc-700/60"
                      >
                        <div className="w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-700 shrink-0 flex items-center justify-center text-[#00D4AA]">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-zinc-200 text-sm truncate">Cadastrar &ldquo;{productSearch}&rdquo; no estoque</p>
                          <p className="text-xs text-zinc-500">salva o produto pra reusar nas próximas vendas</p>
                        </div>
                      </button>
                    </div>
                  )}
                </div>

                {/* Produtos selecionados */}
                {form.produtos.map((p, i) => (
                  <div key={i} className="bg-zinc-800/60 border border-zinc-700/60 rounded-xl p-3 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm text-zinc-200 font-medium leading-snug flex-1 min-w-0">{p.nome}</span>
                      <button
                        type="button"
                        onClick={() => removeProduto(i)}
                        className="p-1 text-zinc-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer shrink-0 mt-0.5"
                      >
                        <IconX size={14} />
                      </button>
                    </div>
                    <div className="flex gap-2 items-end">
                      <div className="flex flex-col flex-1">
                        <span className="text-[10px] text-zinc-500 mb-0.5">Qtd</span>
                        <input type="number" min="1" value={p.qtd} onChange={e => setProdutoField(i, 'qtd', e.target.value)}
                          className="w-full bg-zinc-900 border border-zinc-700 text-white text-center rounded-lg px-2 py-1.5 text-sm outline-none focus:border-[#C79A54] transition" />
                      </div>
                      <div className="flex flex-col flex-[2]">
                        <span className="text-[10px] text-zinc-500 mb-0.5">Preço (R$)</span>
                        <input type="number" min="0" step="0.01" value={p.precoUnitario} onChange={e => setProdutoField(i, 'precoUnitario', e.target.value)}
                          placeholder="0,00"
                          className="w-full bg-zinc-900 border border-zinc-700 text-white rounded-lg px-2 py-1.5 text-sm outline-none focus:border-[#C79A54] transition" />
                      </div>
                      <div className="flex flex-col flex-1">
                        <span className="text-[10px] text-zinc-500 mb-0.5">Desc %</span>
                        <input type="number" min="0" max={descontoMaxPct} value={p.desconto} onChange={e => {
                            const v = Math.min(descontoMaxPct, Math.max(0, parseFloat(e.target.value) || 0))
                            setProdutoField(i, 'desconto', e.target.value === '' ? '' : String(v))
                          }}
                          className="w-full bg-zinc-900 border border-zinc-700 text-white text-center rounded-lg px-2 py-1.5 text-sm outline-none focus:border-[#C79A54] transition" />
                      </div>
                      <div className="flex flex-col items-end shrink-0">
                        <span className="text-[10px] text-zinc-500 mb-0.5">Total</span>
                        <span className="text-sm font-semibold text-emerald-400 py-1.5">{p.precoUnitario ? formatBRL(calcLinhaTotal(p)) : '—'}</span>
                      </div>
                    </div>
                  </div>
                ))}

                {/* Desconto na venda */}
                {subtotalProdutos != null && (
                  <div className="flex flex-col gap-2 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-zinc-400">Desconto na venda</span>
                      {descontoVendaAmt > 0 && (
                        <span className="text-xs text-zinc-500">
                          {formatBRL(subtotalProdutos)} → <span className="text-emerald-400 font-semibold">{formatBRL(totalSugerido!)}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <div className="flex rounded-lg border border-zinc-700 overflow-hidden shrink-0">
                        <button
                          type="button"
                          onClick={() => setDescontoVendaTipo('%')}
                          className={`px-3 py-2 text-sm font-medium transition cursor-pointer ${descontoVendaTipo === '%' ? 'bg-[#C79A54] text-[#16151A]' : 'bg-zinc-800 text-zinc-400 hover:text-[#16151A]'}`}
                        >%</button>
                        <button
                          type="button"
                          onClick={() => setDescontoVendaTipo('R$')}
                          className={`px-3 py-2 text-sm font-medium transition cursor-pointer ${descontoVendaTipo === 'R$' ? 'bg-[#C79A54] text-[#16151A]' : 'bg-zinc-800 text-zinc-400 hover:text-[#16151A]'}`}
                        >R$</button>
                      </div>
                      <input
                        type="number" min="0" step={descontoVendaTipo === '%' ? '1' : '0.01'}
                        max={descontoVendaTipo === '%' ? String(descontoMaxPct) : undefined}
                        value={descontoVendaValor}
                        onChange={e => {
                          // No modo funcionária, desconto % da venda no máximo descontoMaxPct
                          if (descontoVendaTipo === '%' && e.target.value !== '') {
                            const v = Math.min(descontoMaxPct, Math.max(0, parseFloat(e.target.value) || 0))
                            setDescontoVendaValor(String(v))
                          } else {
                            setDescontoVendaValor(e.target.value)
                          }
                        }}
                        placeholder={descontoVendaTipo === '%' ? '0' : '0,00'}
                        className="flex-1 bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#C79A54] transition"
                      />
                    </div>
                  </div>
                )}
              </div>

              <hr className="border-zinc-800" />

              {/* 2. CLIENTE */}
              <Field label="Cliente">
                <div className="relative" ref={dropdownRef}>
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"><IconUser /></span>
                  <input
                    type="text"
                    value={form.clienteSearch}
                    onChange={e => handleClienteInput(e.target.value)}
                    onFocus={() => setClienteDropdown(true)}
                    onBlur={() => setTimeout(() => setClienteDropdown(false), 150)}
                    placeholder="Buscar cliente (opcional)..."
                    autoComplete="off"
                    className={`${INPUT} pl-9 ${form.clienteId ? 'border-[#C79A54]/50' : ''}`}
                  />
                  {form.clienteId && (
                    <button type="button" onClick={() => { setForm(f => ({ ...f, clienteSearch: '', clienteId: '', clienteNome: '' })); setObsCliente('') }} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition">
                      <IconX size={14} />
                    </button>
                  )}
                  {clienteDropdown && form.clienteSearch.length >= 1 && (
                    <div className="absolute z-10 top-full mt-1 w-full bg-zinc-800 border border-zinc-700 rounded-xl shadow-xl overflow-hidden">
                      {clientesFiltrados.length > 0 && clientesFiltrados.map(c => (
                        <button key={c.id} type="button" onMouseDown={() => selectCliente(c)} className="w-full text-left px-4 py-2.5 text-sm text-zinc-200 hover:bg-[#C79A54]/20 hover:text-[#16151A] transition flex items-center gap-2">
                          <span className="w-6 h-6 rounded-full bg-[#C79A54]/20 text-[#E0B36A] flex items-center justify-center text-xs font-bold shrink-0">{c.nome.charAt(0).toUpperCase()}</span>
                          {c.nome}
                        </button>
                      ))}
                      {/* Cadastrar novo cliente na hora */}
                      <button type="button" onMouseDown={abrirCadastroCliente} className={`w-full text-left px-4 py-2.5 text-sm hover:bg-[#C79A54]/20 transition flex items-center gap-2 ${clientesFiltrados.length > 0 ? 'border-t border-zinc-700/60' : ''}`}>
                        <span className="w-6 h-6 rounded-full bg-[#C79A54]/20 text-[#E0B36A] flex items-center justify-center text-sm font-bold shrink-0">+</span>
                        <span className="text-zinc-200">Cadastrar &ldquo;{form.clienteSearch}&rdquo;</span>
                      </button>
                    </div>
                  )}
                </div>
                {form.clienteId && (
                  <p className="text-xs text-[#C79A54] flex items-center gap-1 mt-0.5"><IconCheck size={12}/> Cliente selecionado</p>
                )}

                {/* Observação em 1 linha — o Terny aprende o cliente. Salva
                    sozinho ao sair do campo. Sem formulário, sem travar. */}
                {form.clienteId && (
                  <>
                    <input
                      type="text"
                      value={obsCliente}
                      onChange={e => setObsCliente(e.target.value)}
                      onBlur={() => salvarObsCliente()}
                      placeholder={`💡 O que você sabe de ${form.clienteNome?.split(' ')[0] || 'quem'}? (gosta de X, compra em promoção...)`}
                      className={`${INPUT} mt-2 text-sm`}
                    />
                    {/* Terny sugere a nota a partir do histórico (marca com
                        afinidade real). Um toque adiciona. */}
                    {(() => {
                      const marca = marcaPorCliente[form.clienteId]
                      if (!marca) return null
                      if (obsCliente.toLowerCase().includes(marca.toLowerCase())) return null
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            const nova = (obsCliente.trim() ? `${obsCliente.trim()}, ` : '') + `gosta de ${marca}`
                            setObsCliente(nova)
                            salvarObsCliente(nova)
                          }}
                          className="mt-1.5 self-start text-xs px-2.5 py-1 rounded-full border border-[#C79A54]/40 bg-[#C79A54]/10 text-[#F0CC88] hover:bg-[#C79A54]/20 transition cursor-pointer"
                        >
                          💡 comprou {marca} antes — marcar &quot;gosta de {marca}&quot;?
                        </button>
                      )
                    })()}
                  </>
                )}
              </Field>

              {/* 2b. PARA QUEM (dependentes) */}
              {form.clienteId && clienteDependentes.length > 0 && (
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-zinc-300">Para quem é a compra?</label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedDepId('')}
                      className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition cursor-pointer ${
                        selectedDepId === ''
                          ? 'bg-[#C79A54]/20 border-[#C79A54]/50 text-[#E0B36A]'
                          : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-600'
                      }`}
                    >
                      {form.clienteNome}
                    </button>
                    {clienteDependentes.map(dep => (
                      <button
                        key={dep.id}
                        type="button"
                        onClick={() => setSelectedDepId(dep.id)}
                        className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition cursor-pointer ${
                          selectedDepId === dep.id
                            ? 'bg-[#C79A54]/20 border-[#C79A54]/50 text-[#E0B36A]'
                            : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-600'
                        }`}
                      >
                        {dep.nome} <span className="text-xs opacity-60">({dep.relacao})</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. DATA + VALOR */}
              <div className="grid grid-cols-2 gap-4">
                <Field label="Data *">
                  <input type="date" value={form.dataVenda} onChange={e => setForm(f => ({ ...f, dataVenda: e.target.value }))} className={INPUT} />
                  {form.dataVenda && form.dataVenda < TODAY && (
                    <p className="text-xs text-amber-400 mt-1">Retroativa — caixa de {formatDate(form.dataVenda)}</p>
                  )}
                </Field>
                <Field label={totalSugerido != null ? `Valor — auto` : 'Valor (R$) *'}>
                  <input
                    type="number" min="0" step="0.01"
                    value={totalSugerido != null ? totalSugerido.toFixed(2) : form.valor}
                    onChange={e => setForm(f => ({ ...f, valor: e.target.value }))}
                    readOnly={totalSugerido != null}
                    placeholder="0,00"
                    className={`${INPUT} ${totalSugerido != null ? 'text-emerald-400 border-emerald-500/30 opacity-80' : ''}`}
                  />
                </Field>
              </div>

              {/* 4. PRESENTE */}
              <div className="border border-zinc-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-zinc-200">É um presente?</p>
                    <p className="text-xs text-zinc-500 mt-0.5">Não atualiza as preferências do comprador</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPresente(v => !v)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${isPresente ? 'bg-[#C79A54]' : 'bg-zinc-700'}`}
                  >
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${isPresente ? 'translate-x-6' : 'translate-x-1'}`} />
                  </button>
                </div>
                {isPresente && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-1.5">Tipo do presente</label>
                      <select
                        value={tipoPresente}
                        onChange={e => setTipoPresente(e.target.value)}
                        className={INPUT}
                      >
                        <option value="">Selecionar...</option>
                        <option value="aniversario">Aniversário</option>
                        <option value="namorado">Namorado/a</option>
                        <option value="data_comemorativa">Data comemorativa</option>
                        <option value="amigo_secreto">Amigo secreto</option>
                        <option value="mae">Dia das mães</option>
                        <option value="pai">Dia dos pais</option>
                        <option value="outro">Outro</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-1.5">Tamanho do presenteado</label>
                      <input
                        className={INPUT}
                        value={presenteTamanho}
                        onChange={e => setPresenteTamanho(e.target.value)}
                        placeholder="Ex: M, 40, GG..."
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-1.5">Observação</label>
                      <input
                        className={INPUT}
                        value={obsPresente}
                        onChange={e => setObsPresente(e.target.value)}
                        placeholder="Ex: presente de aniversário de namoro"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 4b. AGRADECIMENTO — liga/desliga a msg de "obrigado pela compra" */}
              {!isPresente && (
                <div className="border border-zinc-800 rounded-xl p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-zinc-200">Enviar agradecimento no WhatsApp</p>
                      <p className="text-xs text-zinc-500 mt-0.5">Desligue em vendas lançadas com atraso — evita o cliente estranhar uma mensagem dias depois.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAgradecer(v => !v)}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${agradecer ? 'bg-[#00D4AA]' : 'bg-zinc-700'}`}
                    >
                      <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${agradecer ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                  </div>
                </div>
              )}

              {/* 4c. CUPOM FISCAL — emitir NFC-e ao fechar a venda (só se a emissão estiver ligada) */}
              {fiscalAtivo && !editing && (
                <div className="border border-zinc-800 rounded-xl p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-zinc-200">Emitir cupom fiscal (NFC-e)</p>
                      <p className="text-xs text-zinc-500 mt-0.5">Sai o cupom na SEFAZ ao fechar a venda. Desligue pra vender sem cupom.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEmitirCupomNaVenda(v => !v)}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${emitirCupomNaVenda ? 'bg-[#C79A54]' : 'bg-zinc-700'}`}
                    >
                      <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${emitirCupomNaVenda ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                  </div>
                  {emitirCupomNaVenda && (
                    <div className="mt-3 pt-3 border-t border-zinc-800/60">
                      <label className="text-xs text-zinc-400">CPF na nota <span className="text-zinc-600">(opcional — só se o cliente pedir)</span></label>
                      <input
                        value={cpfNota}
                        onChange={e => setCpfNota(e.target.value.replace(/[^\d.\-]/g, '').slice(0, 14))}
                        placeholder="000.000.000-00"
                        inputMode="numeric"
                        className="mt-1 w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm placeholder-zinc-600 outline-none focus:border-[#C79A54] [color-scheme:dark]"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* 5. PAGAMENTO — edit only */}
              {editing && (
                <Field label="Pagamento">
                  <button
                    type="button"
                    onClick={() => setShowPayment(true)}
                    className="flex items-center justify-between w-full bg-zinc-800 border border-zinc-700 rounded-xl px-4 py-3 text-sm hover:border-zinc-500 transition cursor-pointer text-left"
                  >
                    <span className={labelFromSlots() ? 'text-white' : 'text-zinc-500'}>
                      {labelFromSlots() || 'Selecionar forma de pagamento...'}
                    </span>
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-zinc-500"><polyline points="9 18 15 12 9 6"/></svg>
                  </button>
                </Field>
              )}

              {formError && (
                <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-2.5">{formError}</p>
              )}
            </div>

            {/* Drawer footer */}
            <div className="px-6 py-4 border-t border-zinc-800 flex gap-3 shrink-0">
              <button onClick={closeDrawer} className="flex-1 text-sm text-zinc-300 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-xl py-3 transition cursor-pointer">
                Cancelar
              </button>
              {editing ? (
                <button onClick={handleSave} disabled={saving} className="flex-1 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-60 rounded-xl py-3 transition cursor-pointer">
                  {saving ? 'Salvando...' : 'Salvar Alterações'}
                </button>
              ) : (
                <button onClick={handleVender} className="flex-1 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] rounded-xl py-3 transition cursor-pointer flex items-center justify-center gap-2">
                  Vender
                  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
                </button>
              )}
            </div>

            {/* ── Payment overlay ── */}
            {showPayment && (
              <div className="absolute inset-0 bg-zinc-900 flex flex-col rounded-t-2xl sm:rounded-none">
                {/* Back + total */}
                <div className="flex items-center gap-3 px-6 py-4 border-b border-zinc-800 shrink-0">
                  <button
                    onClick={() => { setShowPayment(false); if (!editing) resetPayment() }}
                    className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition cursor-pointer"
                  >
                    <IconArrowLeft />
                  </button>
                  <div className="flex-1">
                    <h2 className="font-semibold text-base">Como vai pagar?</h2>
                    {totalFinal > 0 && (
                      <p className="text-sm font-bold text-emerald-400">
                        {formatBRL(totalFinal)}
                        {haverUsado > 0 && (
                          <span className="ml-2 text-xs font-normal text-amber-300">
                            (−{formatBRL(haverUsado)} de haver)
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto px-6 py-6 flex flex-col gap-5">

                  {/* HAVER disponível: abate do total desta compra */}
                  {saldoHaverCliente > 0 && (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-sm text-amber-100">
                          💰 Cliente tem <strong>{formatBRL(saldoHaverCliente)}</strong> em haver
                        </span>
                        {haverUsado <= 0 && (
                          <button
                            type="button"
                            onClick={() => setUsarHaver(String(Math.min(saldoHaverCliente, totalBruto).toFixed(2)))}
                            className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-500 text-zinc-900 hover:bg-amber-400 transition cursor-pointer"
                          >
                            Usar
                          </button>
                        )}
                      </div>
                      {haverUsado > 0 && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-amber-200/80">Usar nesta compra:</span>
                          <input
                            type="number" min="0" step="0.01"
                            max={Math.min(saldoHaverCliente, totalBruto)}
                            value={usarHaver}
                            onChange={e => setUsarHaver(e.target.value)}
                            className="w-24 text-center bg-zinc-800 border border-amber-500/50 rounded-lg text-sm py-1 outline-none focus:border-amber-400 text-white"
                          />
                          <button
                            type="button"
                            onClick={() => setUsarHaver('')}
                            className="text-xs text-zinc-400 hover:text-zinc-200 underline cursor-pointer"
                          >
                            cancelar
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ── Single mode ── */}
                  {!isHibrido && (() => {
                    const s = pagSlots[0]
                    const troco = s.metodo === 'dinheiro' && s.recebido ? parseFloat(s.recebido) - totalFinal : null
                    return (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          {METODOS.map(m => (
                            <button
                              key={m.value}
                              type="button"
                              onClick={() => updateSlot(0, { metodo: m.value, parcelas: null, recebido: '' })}
                              className={`flex flex-col items-center gap-2.5 py-6 rounded-2xl border-2 transition cursor-pointer ${
                                s.metodo === m.value
                                  ? 'border-[#C79A54] bg-[#C79A54]/15 text-[#E0B36A]'
                                  : 'border-zinc-700 bg-zinc-800/60 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
                              }`}
                            >
                              <MetodoIcon value={m.value} />
                              <span className="font-semibold text-sm">{m.label}</span>
                            </button>
                          ))}
                        </div>

                        {/* Crediário — botão separado full-width */}
                        <button
                          type="button"
                          onClick={() => { updateSlot(0, { metodo: 'crediario', parcelas: null, recebido: '' }); setCrEntrada(''); setCrFormaEntrada('pix'); setCrParcelas(null); setCrDataPrimeira(''); if (form.clienteId) carregarScoreCliente(form.clienteId) }}
                          className={`flex items-center gap-3 w-full px-4 py-4 rounded-2xl border-2 transition cursor-pointer ${
                            s.metodo === 'crediario'
                              ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                              : 'border-zinc-700 bg-zinc-800/60 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                          }`}
                        >
                          <MetodoIcon value="crediario" />
                          <div className="flex flex-col items-start">
                            <span className="font-semibold text-sm">Crediário</span>
                            <span className="text-xs opacity-60">Pagar parcelado direto com a loja</span>
                          </div>
                        </button>

                        {s.metodo === 'dinheiro' && (
                          <div className="flex flex-col gap-2">
                            <label className="text-sm font-medium text-zinc-400">Valor recebido</label>
                            <input
                              type="number" min="0" step="0.01" autoFocus
                              value={s.recebido}
                              onChange={e => updateSlot(0, { recebido: e.target.value })}
                              placeholder={`Mínimo ${formatBRL(totalFinal)}`}
                              className={INPUT}
                            />
                            {troco !== null && troco >= 0 && (
                              <p className="text-base font-bold text-emerald-400">Troco: {formatBRL(troco)}</p>
                            )}
                            {troco !== null && troco < 0 && (
                              <p className="text-sm text-red-400">Valor insuficiente</p>
                            )}

                            {/* Sem troco na gaveta? Deixa a diferença como
                                crédito do cliente pra próxima compra. */}
                            {troco !== null && troco > 0 && (
                              form.clienteId ? (
                                <button
                                  type="button"
                                  onClick={() => setTrocoEmHaver(v => !v)}
                                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition cursor-pointer ${
                                    trocoEmHaver
                                      ? 'border-amber-500 bg-amber-500/15'
                                      : 'border-zinc-700 bg-zinc-800/60 hover:border-zinc-600'
                                  }`}
                                >
                                  <span className={`w-5 h-5 shrink-0 rounded border flex items-center justify-center text-xs font-bold ${
                                    trocoEmHaver ? 'border-amber-400 bg-amber-400 text-zinc-900' : 'border-zinc-600 text-transparent'
                                  }`}>✓</span>
                                  <span className="flex flex-col">
                                    <span className={`text-sm font-semibold ${trocoEmHaver ? 'text-amber-200' : 'text-zinc-300'}`}>
                                      Deixar {formatBRL(troco)} em haver
                                    </span>
                                    <span className="text-xs text-zinc-500">
                                      Não dou o troco agora — fica de crédito pro cliente usar depois
                                    </span>
                                  </span>
                                </button>
                              ) : (
                                <p className="text-xs text-zinc-600">
                                  Selecione um cliente acima para poder deixar o troco em haver.
                                </p>
                              )
                            )}
                          </div>
                        )}

                        {s.metodo === 'credito' && (
                          <div className="flex flex-col gap-3">
                            <p className="text-sm font-medium text-zinc-400">Parcelas</p>
                            <div className="grid grid-cols-4 gap-2">
                              {PARCELAS.map(n => (
                                <button key={n} type="button" onClick={() => updateSlot(0, { parcelas: n })}
                                  className={`py-3.5 rounded-xl border text-sm font-bold transition cursor-pointer ${s.parcelas === n ? 'border-[#C79A54] bg-[#C79A54] text-[#16151A]' : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-zinc-500'}`}
                                >{n}x</button>
                              ))}
                            </div>
                            {s.parcelas && totalFinal > 0 && (
                              <p className="text-xs text-zinc-500 text-center">{s.parcelas}x de {formatBRL(totalFinal / s.parcelas)} sem juros</p>
                            )}
                          </div>
                        )}

                        {s.metodo === 'crediario' && (
                          <div className="flex flex-col gap-4 bg-amber-500/5 border border-amber-500/20 rounded-2xl p-4">
                            {!form.clienteId ? (
                              <p className="text-sm text-amber-300">
                                Crediário precisa de cliente cadastrado — selecione o cliente na venda
                                (ou cadastre na hora) pra liberar o fiado com dono e histórico.
                              </p>
                            ) : scoreCliente?.clienteId === form.clienteId ? (
                              (() => {
                                const sc = scorePagador(scoreCliente.crediarios)
                                const lim = limiteCrediario(sc, scoreCliente.limiteManual)
                                const entradaNum = parseFloat(crEntrada) || 0
                                return (
                                  <ScorePagadorBloco
                                    score={sc}
                                    limite={lim}
                                    compacto
                                    alertas={alertasNovoCrediario(sc, lim, Math.max(0, totalFinal - entradaNum))}
                                  />
                                )
                              })()
                            ) : (
                              <p className="text-xs text-zinc-500">Consultando histórico de pagamento do cliente…</p>
                            )}
                            <div>
                              <p className="text-sm font-medium text-zinc-300 mb-2">Entrada (pago agora) — opcional</p>
                              <div className="flex items-center gap-2">
                                <span className="text-sm text-zinc-400 shrink-0">R$</span>
                                <input
                                  type="number" min="0" step="0.01" max={totalFinal}
                                  value={crEntrada}
                                  onChange={e => setCrEntrada(e.target.value)}
                                  placeholder="0,00"
                                  className={INPUT}
                                />
                              </div>
                              {(parseFloat(crEntrada) || 0) > 0 && (
                                <div className="mt-2">
                                  <p className="text-xs text-zinc-500 mb-1.5">Como a entrada foi paga?</p>
                                  <div className="grid grid-cols-4 gap-2">
                                    {(['pix','dinheiro','debito','credito'] as const).map(m => (
                                      <button key={m} type="button" onClick={() => setCrFormaEntrada(m)}
                                        className={`py-2 rounded-lg border text-xs font-medium transition cursor-pointer ${
                                          crFormaEntrada === m
                                            ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                                            : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-zinc-500'
                                        }`}
                                      >
                                        {m === 'pix' ? 'Pix' : m === 'dinheiro' ? 'Dinheiro' : m === 'debito' ? 'Débito' : 'Crédito'}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                              {crEntrada && parseFloat(crEntrada) > 0 && parseFloat(crEntrada) < totalFinal && (
                                <p className="text-xs text-zinc-500 mt-1.5">
                                  Restante a parcelar: <span className="text-amber-400 font-semibold">{formatBRL(Math.max(0, totalFinal - parseFloat(crEntrada)))}</span>
                                </p>
                              )}
                              {(parseFloat(crEntrada) || 0) >= totalFinal && totalFinal > 0 && (
                                <p className="text-xs text-red-400 mt-1.5">
                                  Entrada igual ou maior que o total não é crediário — venda à vista ou reduza a entrada.
                                </p>
                              )}
                            </div>
                            <div>
                              <p className="text-sm font-medium text-zinc-300 mb-2">Número de parcelas</p>
                              <div className="grid grid-cols-4 gap-2">
                                {PARCELAS_CREDIARIO.map(n => (
                                  <button key={n} type="button" onClick={() => setCrParcelas(n)}
                                    className={`py-3.5 rounded-xl border text-sm font-bold transition cursor-pointer ${crParcelas === n ? 'border-amber-500 bg-amber-600 text-white' : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-zinc-600'}`}
                                  >{n}x</button>
                                ))}
                              </div>
                            </div>
                            {crParcelas && (
                              <div>
                                <p className="text-sm font-medium text-zinc-300 mb-2">Vencimento da 1ª parcela</p>
                                <input
                                  type="date"
                                  value={crDataPrimeira}
                                  min={TODAY}
                                  onChange={e => setCrDataPrimeira(e.target.value)}
                                  className={`${INPUT} [color-scheme:dark]`}
                                />
                                {crDataPrimeira && crParcelas && (() => {
                                  const parcelas = montarParcelasCrediario(
                                    totalFinal, parseFloat(crEntrada) || 0, crParcelas, crDataPrimeira,
                                  )
                                  const ultima = parcelas[parcelas.length - 1]
                                  return (
                                    <p className="text-xs text-zinc-500 mt-1.5">
                                      {crParcelas}x de {formatBRL(parcelas[0].valor)}
                                      {ultima.valor !== parcelas[0].valor && ` (última de ${formatBRL(ultima.valor)})`}
                                      {' '}· última vence em {formatDate(ultima.data_vencimento)}
                                    </p>
                                  )
                                })()}
                              </div>
                            )}
                          </div>
                        )}

                        {s.metodo && s.metodo !== 'crediario' && (
                          <button type="button" onClick={enableHibrido}
                            className="text-sm text-zinc-600 hover:text-[#C79A54] transition text-left"
                          >
                            + Dividir em 2 formas de pagamento
                          </button>
                        )}
                      </>
                    )
                  })()}

                  {/* ── Híbrido mode ── */}
                  {isHibrido && (
                    <div className="flex flex-col gap-4">
                      {pagSlots.map((s, idx) => {
                        const slotVal = parseFloat(s.valor) || 0
                        const troco = s.metodo === 'dinheiro' && s.recebido ? parseFloat(s.recebido) - slotVal : null
                        return (
                          <div key={idx} className="bg-zinc-800/50 rounded-2xl p-4 flex flex-col gap-3 border border-zinc-700/50">
                            <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Pagamento {idx + 1}</p>

                            <div className="grid grid-cols-4 gap-1.5">
                              {METODOS.map(m => (
                                <button key={m.value} type="button"
                                  onClick={() => updateSlot(idx, { metodo: m.value, parcelas: null, recebido: '' })}
                                  className={`text-xs py-2.5 rounded-xl border font-medium transition cursor-pointer ${
                                    s.metodo === m.value ? 'border-[#C79A54] bg-[#C79A54] text-[#16151A]' : 'border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-500'
                                  }`}
                                >{m.label}</button>
                              ))}
                            </div>

                            {s.metodo && (
                              <div className="flex items-center gap-2">
                                <span className="text-sm text-zinc-400 shrink-0">R$</span>
                                <input
                                  type="number" min="0" step="0.01"
                                  value={s.valor}
                                  onChange={e => updateSlot(idx, { valor: e.target.value })}
                                  placeholder="0,00"
                                  className="flex-1 bg-zinc-900 border border-zinc-700 text-white rounded-lg px-3 py-2 text-sm outline-none focus:border-[#C79A54] transition"
                                />
                              </div>
                            )}

                            {s.metodo === 'dinheiro' && (
                              <div className="flex flex-col gap-1.5">
                                <input
                                  type="number" min="0" step="0.01"
                                  value={s.recebido}
                                  onChange={e => updateSlot(idx, { recebido: e.target.value })}
                                  placeholder={`Recebido (mín. ${formatBRL(slotVal)})`}
                                  className={INPUT}
                                />
                                {troco !== null && troco >= 0 && <p className="text-sm font-bold text-emerald-400">Troco: {formatBRL(troco)}</p>}
                                {troco !== null && troco < 0 && <p className="text-sm text-red-400">Valor insuficiente</p>}
                              </div>
                            )}

                            {s.metodo === 'credito' && (
                              <div className="flex flex-col gap-2">
                                <div className="grid grid-cols-4 gap-1.5">
                                  {PARCELAS.map(n => (
                                    <button key={n} type="button" onClick={() => updateSlot(idx, { parcelas: n })}
                                      className={`text-xs py-2.5 rounded-xl border font-bold transition cursor-pointer ${s.parcelas === n ? 'border-[#C79A54] bg-[#C79A54] text-[#16151A]' : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-zinc-500'}`}
                                    >{n}x</button>
                                  ))}
                                </div>
                                {s.parcelas && slotVal > 0 && (
                                  <p className="text-xs text-zinc-500">{s.parcelas}x de {formatBRL(slotVal / s.parcelas)}</p>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}

                      <button type="button" onClick={disableHibrido}
                        className="text-xs text-zinc-600 hover:text-zinc-400 transition"
                      >
                        Cancelar divisão de pagamento
                      </button>
                    </div>
                  )}

                </div>

                {/* Confirm button */}
                {canConfirmPayment() && (
                  <div className="px-6 py-4 border-t border-zinc-800 shrink-0">
                    <button
                      onClick={handlePaymentConfirm}
                      disabled={saving}
                      className="w-full text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-60 rounded-xl py-3.5 transition cursor-pointer"
                    >
                      {saving ? 'Salvando...' : editing ? 'Confirmar' : `Registrar Venda`}
                    </button>
                  </div>
                )}
              </div>
            )}

          </div>
        </div>
      )}

      {/* ── Modal Fechar Caixa ── */}
      {showFecharCaixa && caixa && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60" onClick={() => setShowFecharCaixa(false)} />
          <div className="relative w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">

            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 shrink-0">
              <h2 className="font-semibold text-lg">Fechar Caixa</h2>
              <button onClick={() => setShowFecharCaixa(false)} className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition cursor-pointer"><IconX /></button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 flex flex-col gap-5">
              <p className="text-sm text-zinc-500">
                Aberto às {new Date(caixa.data_abertura).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                {caixa.troco_inicial > 0 && ` · Troco inicial: ${formatBRL(caixa.troco_inicial)}`}
              </p>

              {/* Resumo por método */}
              <div>
                <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-2">
                  Resumo do dia · {vendasCaixa.length} venda{vendasCaixa.length !== 1 ? 's' : ''}
                </p>
                <div className="bg-zinc-800/60 border border-zinc-700/60 rounded-xl overflow-hidden">
                  {Object.keys(resumoCaixa).length === 0 ? (
                    <p className="px-4 py-3 text-sm text-zinc-500">Nenhuma venda registrada neste caixa.</p>
                  ) : (
                    <>
                      {Object.entries(resumoCaixa).map(([metodo, valor]) => (
                        <div key={metodo} className="flex items-center justify-between px-4 py-2.5 border-b border-zinc-700/40 last:border-0">
                          <span className="text-sm text-zinc-300">{METODO_LABEL[metodo] ?? metodo}</span>
                          <span className="text-sm font-semibold text-emerald-400">{formatBRL(valor as number)}</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between px-4 py-3 bg-zinc-800/80">
                        <span className="text-sm font-semibold">Total vendido</span>
                        <span className="text-base font-bold text-emerald-400">{formatBRL(totalCaixa)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Conferência de dinheiro */}
              <div>
                <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-2">Conferência do caixa (dinheiro físico)</p>
                <div className="bg-zinc-800/40 rounded-xl p-4 flex flex-col gap-2 text-sm mb-3">
                  <div className="flex justify-between text-zinc-400">
                    <span>Troco inicial</span><span>{formatBRL(caixa.troco_inicial)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Vendas em dinheiro</span><span>{formatBRL(dinheiroEmCaixa)}</span>
                  </div>
                  <div className="flex justify-between font-semibold border-t border-zinc-700 pt-2 mt-1">
                    <span>Esperado em caixa</span><span>{formatBRL(valorEsperadoCaixa)}</span>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-zinc-300">Valor contado (R$)</label>
                  <input
                    type="number" min="0" step="0.01" autoFocus
                    value={valorContado}
                    onChange={e => setValorContado(e.target.value)}
                    placeholder="0,00"
                    className={INPUT}
                  />
                </div>
                {diferencaCaixa !== null && (
                  <div className={`mt-3 flex items-center justify-between rounded-xl px-4 py-3 text-sm font-semibold ${
                    Math.abs(diferencaCaixa) < 0.01 ? 'bg-zinc-800 text-zinc-400'
                    : diferencaCaixa > 0 ? 'bg-emerald-500/10 text-emerald-400'
                    : 'bg-red-500/10 text-red-400'
                  }`}>
                    <span>Diferença</span>
                    <span>
                      {diferencaCaixa > 0.005 ? '+' : ''}{formatBRL(diferencaCaixa)}
                      {' '}
                      {Math.abs(diferencaCaixa) < 0.01 ? '(conferido ✓)' : diferencaCaixa > 0 ? '(sobra)' : '(falta)'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-zinc-800 flex gap-3 shrink-0">
              <button onClick={() => setShowFecharCaixa(false)} className="flex-1 text-sm text-zinc-300 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-xl py-3 transition cursor-pointer">
                Cancelar
              </button>
              <button onClick={handleFecharCaixa} disabled={caixaLoading} className="flex-1 text-sm font-semibold bg-red-600 hover:bg-red-500 disabled:opacity-60 rounded-xl py-3 transition cursor-pointer">
                {caixaLoading ? 'Fechando...' : 'Fechar Caixa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showScanner && (
        <BarcodeScanner
          onScan={onScanBarcode}
          onClose={() => setShowScanner(false)}
          onLabelScan={onLabelScanned}
        />
      )}
    </div>
  )
}
