'use client'

import { useState, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  hojeLoja, limiteCrediario, pagoParcela, saldoCrediario, saldoParcela, scorePagador,
} from '@/lib/crediario'
import {
  HistoricoPagamentos, MSG_MIGRATION_PENDENTE, ReceberParcelaForm, ScorePagadorBloco,
  erroMigrationPendente, type PagamentoLivro,
} from '@/app/components/crediario/CrediarioUI'

export type Dependente = {
  id: string
  nome: string
  relacao: 'marido' | 'pai' | 'filho' | 'filha'
  genero: 'M' | 'F'
  tamanho_camiseta?: string
  tamanho_calca?: string
  tamanho_tenis?: string
  data_nascimento?: string
}

export type Cliente = {
  id: string
  user_id: string
  nome: string
  telefone: string | null
  email: string | null
  cpf: string | null
  genero: 'M' | 'F' | null
  tamanho_camiseta: string | null
  tamanho_calca: string | null
  tamanho_tenis: string | null
  data_nascimento: string | null
  dia_pagamento: number | null
  observacoes: string | null
  compra_para: 'si_mesmo' | 'namorado' | 'namorada' | 'marido' | 'esposa' | 'filhos' | 'presente' | null
  dependentes: Dependente[] | null
  saldo_credito?: number | null
  created_at: string
}

type FormState = {
  nome: string
  telefone: string
  email: string
  cpf: string
  genero: string
  tamanho_camiseta: string
  tamanho_calca: string
  tamanho_tenis: string
  data_nascimento: string
  dia_pagamento: string
  observacoes: string
  compra_para: string
}

type ProdutoHistorico = {
  nome: string
  qtd: number
  tamanho?: string
  preco_unitario?: number
  desconto?: number
  estoque_id?: string
}

type HistoricoVenda = {
  id: string
  valor: number
  data_venda: string
  forma_pagamento: string | null
  produtos: ProdutoHistorico[]
}

type HistoricoCrediario = {
  id: string
  valor_total: number
  valor_entrada: number
  num_parcelas: number
  status: string
  created_at: string
  parcelas_crediario: {
    id: string
    numero: number
    valor: number
    valor_pago?: number | null
    data_vencimento: string
    pago: boolean
    data_pagamento: string | null
  }[]
}

const EMPTY: FormState = {
  nome: '', telefone: '', email: '', cpf: '', genero: '',
  tamanho_camiseta: '', tamanho_calca: '', tamanho_tenis: '',
  data_nascimento: '', dia_pagamento: '', observacoes: '', compra_para: '',
}

const CAMISETAS  = ['P', 'M', 'G', 'GG', 'XGG']
const CALCAS_M   = ['38', '40', '42', '44', '46', '48', '50']
const CALCAS_F   = ['34', '36', '38', '40', '42', '44', '46']
const TENIS_M    = ['37', '38', '39', '40', '41', '42', '43', '44']
const TENIS_F    = ['34', '35', '36', '37', '38', '39', '40']

function sizeConfig(genero: string, lojaConfig: { vende_tenis: boolean | null; vende_feminino: boolean | null } | null) {
  const isFem = genero === 'F'
  const vendeFem = lojaConfig?.vende_feminino ?? false
  const vendeTenis = lojaConfig?.vende_tenis ?? true
  return {
    topLabel:   isFem ? 'Blusa' : 'Camiseta',
    calcaLabel: 'Calça',
    tenisLabel: isFem ? 'Calçado' : 'Tênis',
    topOpts:    CAMISETAS,
    calcaOpts:  isFem ? CALCAS_F : CALCAS_M,
    tenisOpts:  isFem ? TENIS_F : TENIS_M,
    showTenis:  vendeTenis && (!isFem || vendeFem),
  }
}

const INPUT = 'w-full bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20 [color-scheme:dark]'

/* Seletor de tamanho com múltipla escolha (até 2). Guarda como "38/40".
   Cliente que veste dois números seleciona os dois. */
function SizeChips({ options, value, onChange, max = 2, small = false }: {
  options: string[]; value: string; onChange: (v: string) => void; max?: number; small?: boolean
}) {
  const sel = value ? value.split('/').filter(Boolean) : []
  const toggle = (s: string) => {
    let next: string[]
    if (sel.includes(s)) next = sel.filter(x => x !== s)
    else if (sel.length >= max) next = [...sel.slice(1), s] // troca o mais antigo
    else next = [...sel, s]
    /* mantém a ordem das opções pra ficar "38/40" e não "40/38" */
    next.sort((a, b) => options.indexOf(a) - options.indexOf(b))
    onChange(next.join('/'))
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(s => {
        const on = sel.includes(s)
        return (
          <button key={s} type="button" onClick={() => toggle(s)}
            className={`${small ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-sm'} rounded-lg border transition cursor-pointer ${
              on ? 'bg-[#C79A54] border-[#C79A54] text-[#16151A] font-semibold' : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:border-zinc-500'
            }`}>
            {s}
          </button>
        )
      })}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-zinc-300">{label}</label>
      {children}
    </div>
  )
}

function formatDate(d: string) {
  const [y, m, day] = d.split('-')
  return `${day}/${m}/${y}`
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

function labelPagamento(fp: string | null): string {
  if (!fp) return '—'
  if (fp === 'crediario') return 'Crediário'
  if (fp.includes('+')) {
    return fp.split('+').map(p => {
      const [met] = p.split(':')
      return labelMetodo(met)
    }).join(' + ')
  }
  return labelMetodo(fp)
}

const IconPlus = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
  </svg>
)
const IconUpload = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
  </svg>
)
const IconEdit = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
  </svg>
)
const IconTrash = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6M14 11v6M9 6V4h6v2" />
  </svg>
)
const IconX = ({ size = 18 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
)
const IconCheck = ({ size = 14 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 18 4 13" />
  </svg>
)
const IconSearch = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
)
const IconHistory = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/>
    <path d="M12 7v5l4 2"/>
  </svg>
)

type ComprasCliente = { ultima_compra: string | null; total_gasto: number }

export default function ClientesClient({
  user,
  initialClientes,
  lojaConfig,
  comprasPorCliente = {},
}: {
  user: { id: string; email: string }
  initialClientes: Cliente[]
  lojaConfig: { vende_tenis: boolean | null; vende_feminino: boolean | null } | null
  comprasPorCliente?: Record<string, ComprasCliente>
}) {
  const supabase = createClient()
  const router = useRouter()
  const [colarOpen, setColarOpen] = useState(false)
  const [clientes, setClientes] = useState(initialClientes)
  const [drawer, setDrawer] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'dados' | 'historico' | 'ia'>('dados')
  const [editing, setEditing] = useState<Cliente | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const [search, setSearch] = useState('')
  const [ordenarPor, setOrdenarPor] = useState<'ultima_compra' | 'total_gasto' | null>(null)
  const [ordemAsc, setOrdemAsc] = useState(false)
  type FiltroRapido = 'sumidos' | 'aniversariantes' | 'sem_tamanho'
  const [filtrosRapidos, setFiltrosRapidos] = useState<Set<FiltroRapido>>(new Set())
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null)
  const csvInput = useRef<HTMLInputElement>(null)
  const [historicoVendas, setHistoricoVendas] = useState<HistoricoVenda[]>([])
  const [historicoCrediarios, setHistoricoCrediarios] = useState<HistoricoCrediario[]>([])
  const [loadingHistorico, setLoadingHistorico] = useState(false)
  const [insightCliente, setInsightCliente] = useState<Record<string, unknown> | null>(null)
  const [loadingInsight, setLoadingInsight] = useState(false)
  const [calculandoInsight, setCalculandoInsight] = useState(false)

  const [pagandoParcelaCliente, setPagandoParcelaCliente] = useState<{ crediarioId: string; parcelaId: string } | null>(null)
  const [pagamentosCliente, setPagamentosCliente] = useState<PagamentoLivro[]>([])
  const [limiteManualCliente, setLimiteManualCliente] = useState<number | null>(null)
  const [limiteEditando, setLimiteEditando] = useState('')
  const [salvandoLimite, setSalvandoLimite] = useState(false)

  const [dependentes, setDependentes] = useState<Dependente[]>([])
  const [addingDep, setAddingDep] = useState(false)
  const [editingDepId, setEditingDepId] = useState<string | null>(null)
  const [depForm, setDepForm] = useState({ nome: '', relacao: '' as Dependente['relacao'] | '', genero: '' as 'M' | 'F' | '', tamanho_camiseta: '', tamanho_calca: '', tamanho_tenis: '', data_nascimento: '' })

  /* HAVER (crédito do cliente) — saldo + extrato + lançamento manual */
  type Lancamento = { id: string; valor: number; tipo: string; descricao: string | null; created_at: string }
  const [haverExtrato, setHaverExtrato] = useState<Lancamento[]>([])
  const [haverAberto, setHaverAberto] = useState(false)
  const [haverValor, setHaverValor] = useState('')
  const [haverDesc, setHaverDesc] = useState('')
  const [haverSalvando, setHaverSalvando] = useState(false)

  async function carregarHaver(clienteId: string) {
    const { data } = await supabase
      .from('cliente_creditos')
      .select('id, valor, tipo, descricao, created_at')
      .eq('cliente_id', clienteId)
      .order('created_at', { ascending: false })
      .limit(30)
    setHaverExtrato((data ?? []) as Lancamento[])
  }

  /* sinal: +1 adiciona crédito, -1 retira (ex: cliente sacou / usou fora do sistema) */
  async function lancarHaver(sinal: 1 | -1) {
    if (!editing) return
    const bruto = Math.abs(parseFloat(haverValor.replace(',', '.')) || 0)
    if (bruto <= 0) { showToast('Informe um valor', 'error'); return }
    setHaverSalvando(true)
    const valor = sinal * bruto
    const { error } = await supabase.from('cliente_creditos').insert({
      user_id: editing.user_id,
      cliente_id: editing.id,
      valor,
      tipo: 'manual',
      descricao: haverDesc.trim() || (sinal > 0 ? 'Crédito lançado manualmente' : 'Baixa lançada manualmente'),
    })
    setHaverSalvando(false)
    if (error) { showToast(error.message, 'error'); return }

    /* atualiza saldo local (o trigger do banco já recalculou o real) */
    const novoSaldo = (Number(editing.saldo_credito) || 0) + valor
    setEditing(c => c ? { ...c, saldo_credito: novoSaldo } : c)
    setClientes(cs => cs.map(c => c.id === editing.id ? { ...c, saldo_credito: novoSaldo } : c))
    setHaverValor(''); setHaverDesc('')
    await carregarHaver(editing.id)
    showToast(sinal > 0 ? 'Haver adicionado' : 'Haver baixado')
  }

  function field(key: keyof FormState) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm(f => ({ ...f, [key]: e.target.value }))
  }

  function showToast(msg: string, type: 'success' | 'error' = 'success') {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4000)
  }

  function openNew() {
    setEditing(null); setForm(EMPTY); setFormError(''); setDrawer(true)
  }

  function openEdit(c: Cliente) {
    setEditing(c)
    setForm({
      nome: c.nome,
      telefone: c.telefone ?? '',
      email: c.email ?? '',
      cpf: c.cpf ?? '',
      tamanho_camiseta: c.tamanho_camiseta ?? '',
      tamanho_calca: c.tamanho_calca ?? '',
      genero: c.genero ?? '',
      tamanho_tenis: c.tamanho_tenis ?? '',
      data_nascimento: c.data_nascimento ?? '',
      dia_pagamento: c.dia_pagamento?.toString() ?? '',
      observacoes: c.observacoes ?? '',
      compra_para: c.compra_para ?? '',
    })
    setDependentes(c.dependentes ?? [])
    setAddingDep(false); setEditingDepId(null)
    setFormError(''); setDrawerTab('dados'); setDrawer(true)
    loadHistorico(c)
  }

  function openPerfil(c: Cliente) {
    openEdit(c)
    setDrawerTab('historico')
  }

  function closeDrawer() {
    setDrawer(false); setEditing(null); setFormError('')
    setHistoricoVendas([]); setHistoricoCrediarios([]); setInsightCliente(null)
    setDependentes([]); setAddingDep(false); setEditingDepId(null)
  }

  async function loadHistorico(c: Cliente) {
    setLoadingHistorico(true)
    const [{ data: vendas }, { data: crediarios }, { data: pagamentos }, limiteRes] = await Promise.all([
      supabase.from('vendas').select('id, valor, data_venda, forma_pagamento, produtos')
        .eq('cliente_id', c.id).order('data_venda', { ascending: false }),
      supabase.from('crediario').select('*, parcelas_crediario(*)')
        .eq('cliente_id', c.id).order('created_at', { ascending: false }),
      /* livro de pagamentos: antes da migration a tabela não existe,
         erro vira lista vazia sem quebrar a ficha */
      supabase.from('crediario_pagamentos').select('*')
        .eq('cliente_id', c.id)
        .order('data_pagamento', { ascending: false })
        .order('registrado_em', { ascending: false }),
      supabase.from('clientes').select('limite_crediario')
        .eq('id', c.id).maybeSingle(),
    ])
    setHistoricoVendas((vendas ?? []) as HistoricoVenda[])
    setHistoricoCrediarios((crediarios ?? []) as HistoricoCrediario[])
    setPagamentosCliente((pagamentos ?? []) as PagamentoLivro[])
    const limite = limiteRes.error ? null : (limiteRes.data?.limite_crediario ?? null)
    setLimiteManualCliente(limite)
    setLimiteEditando(limite != null ? String(limite).replace('.', ',') : '')
    setLoadingHistorico(false)
  }

  /* Limite manual do dono (vazio = volta pra sugestão pelo score) */
  async function salvarLimiteManual() {
    if (!editing) return
    const texto = limiteEditando.trim()
    const valor = texto === '' ? null
      : parseFloat(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto)
    if (valor != null && !(valor > 0)) { showToast('Informe um limite válido ou deixe vazio.', 'error'); return }
    setSalvandoLimite(true)
    const { error } = await supabase.from('clientes')
      .update({ limite_crediario: valor }).eq('id', editing.id)
    setSalvandoLimite(false)
    if (error) {
      showToast(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message, 'error')
      return
    }
    setLimiteManualCliente(valor)
    showToast(valor == null ? 'Limite voltou pra sugestão automática.' : 'Limite de crediário salvo.')
  }

  async function loadInsight(c: Cliente) {
    setLoadingInsight(true)
    const { data } = await supabase
      .from('contato_insights')
      .select('classificacao,tendencia,total_gasto,qtd_compras,ticket_medio,dias_sem_comprar,ultima_compra,ritmo_compra_dias,mes_pico,marcas_favoritas,tamanhos')
      .eq('cliente_id', c.id)
      .maybeSingle()
    setInsightCliente(data as Record<string, unknown> | null)
    setLoadingInsight(false)
  }

  async function calcularInsight(c: Cliente) {
    setCalculandoInsight(true)
    const res = await fetch('/api/clientes/calcular-insight', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clienteId: c.id }),
    })
    const { insight } = await res.json()
    if (insight) setInsightCliente(insight)
    setCalculandoInsight(false)
  }

  /* Receber parcela na ficha: mesma transação de Vendas — parcial com
     data do pagamento editável, livro de pagamentos, caixa junto. */
  async function handleReceberParcelaCliente(
    crediarioId: string,
    parcelaId: string,
    dados: { valor: number; forma: string; dataPagamento: string },
  ) {
    if (!editing) return
    const { error } = await supabase.rpc('receber_crediario', {
      p_crediario_id: crediarioId,
      p_parcela_id: parcelaId,
      p_valor: dados.valor,
      p_forma: dados.forma,
      p_data_pagamento: dados.dataPagamento,
      p_recebido_por: 'Dono',
    })
    if (error) {
      showToast(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message, 'error')
      return
    }
    setPagandoParcelaCliente(null)
    await loadHistorico(editing)
    showToast('Parcela recebida e lançada no faturamento.')
  }

  async function handleEstornarPagamentoCliente(grupoId: string) {
    if (!editing) return
    const { error } = await supabase.rpc('estornar_pagamento_crediario', {
      p_grupo_id: grupoId,
      p_motivo: null,
    })
    if (error) {
      showToast(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message, 'error')
      return
    }
    await loadHistorico(editing)
    showToast('Recebimento estornado — parcela reaberta.')
  }

  async function handleSave() {
    if (!form.nome.trim()) { setFormError('Nome é obrigatório.'); return }
    setSaving(true); setFormError('')

    /* Se o mini-form de dependente ainda está aberto com dados válidos, inclui automaticamente */
    let depsFinal = dependentes
    if (editingDepId && depForm.nome.trim() && depForm.relacao && depForm.genero) {
      depsFinal = dependentes.map(d => d.id === editingDepId ? {
        ...d,
        nome: depForm.nome.trim(),
        relacao: depForm.relacao as Dependente['relacao'],
        genero: depForm.genero as 'M' | 'F',
        tamanho_camiseta: depForm.tamanho_camiseta || undefined,
        tamanho_calca: depForm.tamanho_calca || undefined,
        tamanho_tenis: depForm.tamanho_tenis || undefined,
        data_nascimento: depForm.data_nascimento || undefined,
      } : d)
      setDependentes(depsFinal)
      setEditingDepId(null)
    } else if (addingDep && depForm.nome.trim() && depForm.relacao && depForm.genero) {
      const pendente: Dependente = {
        id: `dep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        nome: depForm.nome.trim(),
        relacao: depForm.relacao as Dependente['relacao'],
        genero: depForm.genero as 'M' | 'F',
        tamanho_camiseta: depForm.tamanho_camiseta || undefined,
        tamanho_calca: depForm.tamanho_calca || undefined,
        tamanho_tenis: depForm.tamanho_tenis || undefined,
        data_nascimento: depForm.data_nascimento || undefined,
      }
      depsFinal = [...dependentes, pendente]
      setDependentes(depsFinal)
      setAddingDep(false)
    }

    const payload = {
      nome: form.nome.trim(),
      telefone: form.telefone || null,
      email: form.email || null,
      cpf: form.cpf.replace(/\D/g, '') || null,
      genero: (form.genero as 'M' | 'F') || null,
      tamanho_camiseta: form.tamanho_camiseta || null,
      tamanho_calca: form.tamanho_calca || null,
      tamanho_tenis: form.tamanho_tenis || null,
      data_nascimento: form.data_nascimento || null,
      dia_pagamento: form.dia_pagamento ? Number(form.dia_pagamento) : null,
      observacoes: form.observacoes || null,
      compra_para: form.compra_para || null,
      dependentes: depsFinal,
    }

    if (editing) {
      const { data, error } = await supabase
        .from('clientes')
        .update(payload)
        .eq('id', editing.id)
        .eq('user_id', user.id)
        .select()
      if (error) { setFormError(error.message); setSaving(false); return }
      if (!data || data.length === 0) {
        setFormError('Não foi possível salvar. Tente novamente.')
        setSaving(false)
        return
      }
      setClientes(cs => cs.map(c => c.id === editing.id ? data[0] : c))
      showToast('Cliente atualizado com sucesso.')
    } else {
      const { data, error } = await supabase.from('clientes').insert({ ...payload, user_id: user.id }).select()
      if (error) { setFormError(error.message); setSaving(false); return }
      const inserted = data?.[0]
      if (inserted) setClientes(cs => [inserted, ...cs])
      showToast('Cliente adicionado com sucesso.')
    }

    setSaving(false); closeDrawer()
  }

  async function handleDelete(id: string) {
    setDeleting(id)
    const { error } = await supabase.from('clientes').delete().eq('id', id)
    if (!error) { setClientes(cs => cs.filter(c => c.id !== id)); showToast('Cliente removido.') }
    else showToast(error.message, 'error')
    setDeleting(null); setConfirmDelete(null)
  }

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
        .filter(r => r['nome'])

      if (!rows.length) { showToast('Nenhum dado válido encontrado no CSV.', 'error'); return }

      const inserts = rows.map(r => ({
        user_id: user.id,
        nome: r['nome'],
        telefone: r['telefone'] || null,
        email: r['email'] || null,
        cpf: (r['cpf'] ?? '').replace(/\D/g, '') || null,
        tamanho_camiseta: CAMISETAS.includes(r['tamanho_camiseta']) ? r['tamanho_camiseta'] : null,
        tamanho_calca:    [...CALCAS_M, ...CALCAS_F].includes(r['tamanho_calca']) ? r['tamanho_calca'] : null,
        tamanho_tenis:    [...TENIS_M, ...TENIS_F].includes(r['tamanho_tenis'])   ? r['tamanho_tenis'] : null,
        data_nascimento: r['data_nascimento'] || null,
        dia_pagamento: r['dia_pagamento'] ? Number(r['dia_pagamento']) : null,
        observacoes: r['observacoes'] || null,
      }))

      const { data, error } = await supabase.from('clientes').insert(inserts).select()
      if (error) { showToast(`Erro na importação: ${error.message}`, 'error'); return }
      setClientes(cs => [...(data ?? []), ...cs])
      showToast(`${data?.length ?? 0} cliente(s) importado(s) com sucesso.`)
    }
    reader.readAsText(file, 'UTF-8')
    e.target.value = ''
  }

  const hojeStr = hojeLoja()
  const mesAtual = new Date().getMonth() + 1
  const semTamanho = (c: Cliente) => !c.tamanho_camiseta && !c.tamanho_calca && !c.tamanho_tenis
  const diasSemComprar = (c: Cliente) => {
    const ultima = comprasPorCliente[c.id]?.ultima_compra
    if (!ultima) return null
    return Math.floor((new Date(hojeStr).getTime() - new Date(ultima).getTime()) / 86400000)
  }

  const filtered = clientes
    .filter(c =>
      c.nome.toLowerCase().includes(search.toLowerCase()) ||
      (c.email ?? '').toLowerCase().includes(search.toLowerCase()) ||
      (c.telefone ?? '').includes(search)
    )
    .filter(c => {
      if (filtrosRapidos.has('sumidos')) {
        const d = diasSemComprar(c)
        if (d === null || d < 60) return false
      }
      if (filtrosRapidos.has('aniversariantes')) {
        if (!c.data_nascimento) return false
        const mesNasc = Number(c.data_nascimento.split('-')[1])
        if (mesNasc !== mesAtual) return false
      }
      if (filtrosRapidos.has('sem_tamanho') && !semTamanho(c)) return false
      return true
    })
    .sort((a, b) => {
      if (!ordenarPor) return 0
      const va = ordenarPor === 'total_gasto' ? (comprasPorCliente[a.id]?.total_gasto ?? 0) : (comprasPorCliente[a.id]?.ultima_compra ?? '')
      const vb = ordenarPor === 'total_gasto' ? (comprasPorCliente[b.id]?.total_gasto ?? 0) : (comprasPorCliente[b.id]?.ultima_compra ?? '')
      const cmp = va < vb ? -1 : va > vb ? 1 : 0
      return ordemAsc ? cmp : -cmp
    })

  function toggleFiltroRapido(f: FiltroRapido) {
    setFiltrosRapidos(prev => { const s = new Set(prev); if (s.has(f)) s.delete(f); else s.add(f); return s })
  }
  function alternarOrdenacao(campo: 'ultima_compra' | 'total_gasto') {
    if (ordenarPor === campo) setOrdemAsc(a => !a)
    else { setOrdenarPor(campo); setOrdemAsc(false) }
  }
  function formatarDiasAtras(dataISO: string | null): string {
    if (!dataISO) return '—'
    const dias = Math.floor((new Date(hojeStr).getTime() - new Date(dataISO).getTime()) / 86400000)
    if (dias === 0) return 'Hoje'
    if (dias === 1) return 'Ontem'
    return `há ${dias}d`
  }

  return (
    <div className="min-h-screen bg-[#09090b] text-white">
      <main className="max-w-6xl mx-auto px-6 py-8">

        {/* Page title + actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold">Clientes</h1>
            <p className="text-zinc-500 text-sm mt-0.5">
              {clientes.length} cliente{clientes.length !== 1 ? 's' : ''} cadastrado{clientes.length !== 1 ? 's' : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input ref={csvInput} type="file" accept=".csv" className="hidden" onChange={handleCSVChange} />
            <button
              onClick={() => setColarOpen(true)}
              className="flex items-center gap-2 text-sm text-zinc-200 bg-[#C79A54]/15 hover:bg-[#C79A54]/25 border border-[#C79A54]/30 rounded-lg px-4 py-2 transition cursor-pointer"
            >
              📋 Colar lista
            </button>
            <button
              onClick={() => csvInput.current?.click()}
              className="flex items-center gap-2 text-sm text-zinc-300 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 rounded-lg px-4 py-2 transition cursor-pointer"
            >
              <IconUpload /> CSV
            </button>
            <button
              onClick={openNew}
              onTouchEnd={(e) => { e.preventDefault(); openNew(); }}
              className="flex items-center gap-2 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] rounded-lg px-4 py-2 transition cursor-pointer shadow-lg shadow-[#C79A54]/20"
            >
              <IconPlus /> Novo Cliente
            </button>
          </div>
        </div>

        {/* Toast */}
        {toast && (
          <div className={`mb-5 flex items-center gap-2 text-sm rounded-lg px-4 py-2.5 border ${
            toast.type === 'success'
              ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
              : 'text-red-400 bg-red-500/10 border-red-500/20'
          }`}>
            {toast.type === 'success' ? <IconCheck size={15} /> : <IconX size={15} />}
            {toast.msg}
          </div>
        )}

        {colarOpen && (
          <ColarListaModal
            onClose={() => setColarOpen(false)}
            onDone={(inseridos, duplicados) => {
              setColarOpen(false)
              showToast(`${inseridos} cliente(s) importado(s)${duplicados ? `, ${duplicados} já existiam` : ''}.`)
              router.refresh()
            }}
          />
        )}

        {/* Search */}
        <div className="mb-5">
          <div className="relative w-full sm:w-72">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none">
              <IconSearch />
            </span>
            <input
              type="text"
              placeholder="Buscar clientes..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-800 text-white placeholder-zinc-500 rounded-lg pl-9 pr-4 py-2 text-sm outline-none focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20 transition"
            />
          </div>

          {/* Filtros rápidos */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            {([
              ['sumidos', '😴 Sumidos há +60 dias'],
              ['aniversariantes', '🎂 Aniversariantes do mês'],
              ['sem_tamanho', '📏 Sem tamanho cadastrado'],
            ] as [FiltroRapido, string][]).map(([key, label]) => (
              <button
                key={key}
                onClick={() => toggleFiltroRapido(key)}
                className={`text-xs font-medium rounded-full px-3 py-1.5 border transition cursor-pointer ${
                  filtrosRapidos.has(key)
                    ? 'bg-[#C79A54]/20 border-[#C79A54]/50 text-[#E0B36A]'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Table / Empty state */}
        {filtered.length === 0 ? (
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-16 flex flex-col items-center gap-3 text-center">
            <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-zinc-500">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </div>
            {search ? (
              <>
                <p className="font-medium text-zinc-300">Nenhum resultado para &quot;{search}&quot;</p>
                <p className="text-zinc-500 text-sm">Tente buscar por nome, email ou telefone.</p>
                <button onClick={() => setSearch('')} className="mt-1 text-sm text-[#C79A54] hover:text-[#E0B36A] transition">
                  Limpar busca
                </button>
              </>
            ) : (
              <>
                <p className="font-medium text-zinc-300">Nenhum cliente ainda</p>
                <p className="text-zinc-500 text-sm">Adicione o primeiro cliente ou importe via CSV.</p>
                <button
                  onClick={openNew}
                  className="mt-2 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] rounded-lg px-5 py-2 transition cursor-pointer"
                >
                  Novo Cliente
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
                    <th className="text-left text-xs font-semibold text-zinc-500 uppercase tracking-wider px-4 py-3">Nome</th>
                    <th className="text-left text-xs font-semibold text-zinc-500 uppercase tracking-wider px-4 py-3">Telefone</th>
                    <th className="text-left text-xs font-semibold text-zinc-500 uppercase tracking-wider px-4 py-3">E-mail</th>
                    <th className="text-left text-xs font-semibold text-zinc-500 uppercase tracking-wider px-4 py-3">Tamanhos</th>
                    <th className="text-left text-xs font-semibold text-zinc-500 uppercase tracking-wider px-4 py-3">Nascimento</th>
                    <th className="text-left text-xs font-semibold text-zinc-500 uppercase tracking-wider px-4 py-3">Dia Pag.</th>
                    <th className="px-4 py-3">
                      <button onClick={() => alternarOrdenacao('ultima_compra')} className="flex items-center gap-1 text-xs font-semibold text-zinc-500 hover:text-zinc-300 uppercase tracking-wider transition cursor-pointer whitespace-nowrap">
                        Última compra {ordenarPor === 'ultima_compra' && (ordemAsc ? '↑' : '↓')}
                      </button>
                    </th>
                    <th className="px-4 py-3">
                      <button onClick={() => alternarOrdenacao('total_gasto')} className="flex items-center gap-1 text-xs font-semibold text-zinc-500 hover:text-zinc-300 uppercase tracking-wider transition cursor-pointer whitespace-nowrap">
                        Total gasto {ordenarPor === 'total_gasto' && (ordemAsc ? '↑' : '↓')}
                      </button>
                    </th>
                    <th className="px-4 py-3 w-24" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {filtered.map(c => (
                    <tr key={c.id} className="hover:bg-white/[0.025] transition group">
                      <td className="px-4 py-3 font-medium whitespace-nowrap">
                        <button onClick={() => openPerfil(c)} className="hover:text-[#C79A54] transition cursor-pointer text-left">
                          {c.nome}
                          {c.genero && (
                            <span className={`ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded ${c.genero === 'M' ? 'bg-blue-500/15 text-blue-400' : 'bg-pink-500/15 text-pink-400'}`}>
                              {c.genero}
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-zinc-400 whitespace-nowrap">{c.telefone ?? <span className="text-zinc-700">—</span>}</td>
                      <td className="px-4 py-3 text-zinc-400 whitespace-nowrap">{c.email ?? <span className="text-zinc-700">—</span>}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 flex-wrap">
                          {c.tamanho_camiseta && (
                            <span className="px-1.5 py-0.5 bg-[#C79A54]/15 border border-[#C79A54]/25 text-[#E0B36A] rounded text-xs font-medium whitespace-nowrap">
                              Cam {c.tamanho_camiseta}
                            </span>
                          )}
                          {c.tamanho_calca && (
                            <span className="px-1.5 py-0.5 bg-blue-500/15 border border-blue-500/25 text-blue-300 rounded text-xs font-medium whitespace-nowrap">
                              Cal {c.tamanho_calca}
                            </span>
                          )}
                          {c.tamanho_tenis && (
                            <span className="px-1.5 py-0.5 bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 rounded text-xs font-medium whitespace-nowrap">
                              Tên {c.tamanho_tenis}
                            </span>
                          )}
                          {semTamanho(c) && (
                            <button
                              onClick={() => openEdit(c)}
                              title="Clique pra completar os tamanhos"
                              className="flex items-center gap-1 text-xs font-medium text-amber-400 bg-amber-500/10 border border-amber-500/25 rounded px-1.5 py-0.5 hover:bg-amber-500/20 transition cursor-pointer whitespace-nowrap"
                            >
                              ⚠️ sem tamanho
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-zinc-400 whitespace-nowrap">{c.data_nascimento ? formatDate(c.data_nascimento) : <span className="text-zinc-700">—</span>}</td>
                      <td className="px-4 py-3 text-zinc-400 whitespace-nowrap">{c.dia_pagamento ? `Dia ${c.dia_pagamento}` : <span className="text-zinc-700">—</span>}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {comprasPorCliente[c.id]?.ultima_compra ? (
                          <span className={(diasSemComprar(c) ?? 0) >= 60 ? 'text-amber-400' : 'text-zinc-400'}>
                            {formatarDiasAtras(comprasPorCliente[c.id].ultima_compra)}
                          </span>
                        ) : <span className="text-zinc-700">Nunca comprou</span>}
                      </td>
                      <td className="px-4 py-3 text-zinc-300 font-medium whitespace-nowrap">
                        {comprasPorCliente[c.id]?.total_gasto
                          ? comprasPorCliente[c.id].total_gasto.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
                          : <span className="text-zinc-700">—</span>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1 h-6">
                          {confirmDelete === c.id ? (
                            <>
                              <span className="text-xs text-zinc-400 mr-1 whitespace-nowrap">Excluir?</span>
                              <button
                                onClick={() => handleDelete(c.id)}
                                disabled={deleting === c.id}
                                className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer disabled:opacity-50"
                                title="Confirmar exclusão"
                              >
                                <IconCheck />
                              </button>
                              <button
                                onClick={() => setConfirmDelete(null)}
                                className="p-1.5 text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 rounded-lg transition cursor-pointer"
                                title="Cancelar"
                              >
                                <IconX size={14} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => openEdit(c)}
                                className="p-1.5 text-zinc-500 hover:text-white hover:bg-zinc-800 rounded-lg transition cursor-pointer opacity-0 group-hover:opacity-100"
                                title="Editar"
                              >
                                <IconEdit />
                              </button>
                              <button
                                onClick={() => setConfirmDelete(c.id)}
                                className="p-1.5 text-zinc-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer opacity-0 group-hover:opacity-100"
                                title="Excluir"
                              >
                                <IconTrash />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <p className="text-xs text-zinc-700 mt-4 font-mono">
          CSV: nome, telefone, email, genero (M/F), tamanho_camiseta, tamanho_calca, tamanho_tenis, data_nascimento, dia_pagamento, observacoes
        </p>
      </main>

      {/* Drawer */}
      {drawer && (
        <div className="fixed inset-0 z-[200] flex items-end sm:items-stretch sm:justify-end">
          <div
            className="absolute inset-0 bg-black/60"
            onClick={closeDrawer}
          />
          <div className="relative w-full sm:max-w-md bg-zinc-900 border-t border-zinc-800 sm:border-t-0 sm:border-l rounded-t-2xl sm:rounded-none h-[92vh] sm:h-full flex flex-col shadow-2xl">

            {/* Drawer header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 shrink-0">
              <div>
                <h2 className="font-semibold text-lg">{editing ? editing.nome : 'Novo Cliente'}</h2>
                {editing && <p className="text-xs text-zinc-500 mt-0.5">{editing.telefone ?? editing.email ?? 'Sem contato'}</p>}
              </div>
              <button onClick={closeDrawer} className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition cursor-pointer">
                <IconX />
              </button>
            </div>

            {/* Tabs — só para clientes existentes */}
            {editing && (
              <div className="flex border-b border-zinc-800 shrink-0">
                <button
                  onClick={() => setDrawerTab('dados')}
                  className={`flex-1 py-2.5 text-sm font-medium transition cursor-pointer ${drawerTab === 'dados' ? 'text-white border-b-2 border-[#C79A54]' : 'text-zinc-500 hover:text-zinc-300'}`}
                >
                  Cadastro
                </button>
                <button
                  onClick={() => { setDrawerTab('historico'); if (editing) loadHistorico(editing) }}
                  className={`flex-1 py-2.5 text-sm font-medium transition cursor-pointer ${drawerTab === 'historico' ? 'text-white border-b-2 border-[#C79A54]' : 'text-zinc-500 hover:text-zinc-300'}`}
                >
                  Histórico
                </button>
                <button
                  onClick={() => { setDrawerTab('ia'); if (editing) loadInsight(editing) }}
                  className={`flex-1 py-2.5 text-sm font-medium transition cursor-pointer ${drawerTab === 'ia' ? 'text-white border-b-2 border-[#00D4AA]' : 'text-zinc-500 hover:text-zinc-300'}`}
                >
                  IA
                </button>
              </div>
            )}

            {/* Drawer body — aba Histórico */}
            {editing && drawerTab === 'historico' && (
              <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5 flex flex-col gap-5">

                {/* HAVER — crédito que a loja deve ao cliente (troco não
                    devolvido, devolução, ajuste). Fica no Histórico junto
                    com as demais movimentações de dinheiro. */}
                {(() => {
                  const saldo = Number(editing.saldo_credito) || 0
                  return (
                    <div className={`rounded-xl border p-3.5 flex flex-col gap-3 ${
                      saldo > 0 ? 'border-amber-500/40 bg-amber-500/10' : 'border-zinc-800 bg-zinc-900/40'
                    }`}>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex flex-col">
                          <span className="text-xs text-zinc-400">Haver (crédito do cliente)</span>
                          <span className={`text-lg font-bold ${saldo > 0 ? 'text-amber-300' : 'text-zinc-500'}`}>
                            {saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const abrindo = !haverAberto
                            setHaverAberto(abrindo)
                            if (abrindo) carregarHaver(editing.id)
                          }}
                          className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:border-zinc-500 hover:text-white transition cursor-pointer"
                        >
                          {haverAberto ? 'Fechar' : 'Lançar / extrato'}
                        </button>
                      </div>

                      {haverAberto && (
                        <div className="flex flex-col gap-3 pt-1 border-t border-zinc-700/60">
                          <div className="flex flex-col gap-2">
                            <div className="flex gap-2">
                              <input
                                type="number" min="0" step="0.01" inputMode="decimal"
                                value={haverValor}
                                onChange={e => setHaverValor(e.target.value)}
                                placeholder="Valor"
                                className="w-28 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm outline-none focus:border-amber-400 text-white"
                              />
                              <input
                                type="text"
                                value={haverDesc}
                                onChange={e => setHaverDesc(e.target.value)}
                                placeholder="Motivo (opcional)"
                                className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm outline-none focus:border-amber-400 text-white"
                              />
                            </div>
                            <div className="flex gap-2">
                              <button type="button" disabled={haverSalvando} onClick={() => lancarHaver(1)}
                                className="flex-1 py-2 rounded-lg bg-amber-500 text-zinc-900 text-sm font-semibold hover:bg-amber-400 transition cursor-pointer disabled:opacity-50">
                                + Adicionar haver
                              </button>
                              <button type="button" disabled={haverSalvando || saldo <= 0} onClick={() => lancarHaver(-1)}
                                className="flex-1 py-2 rounded-lg border border-zinc-700 text-zinc-300 text-sm font-semibold hover:border-zinc-500 hover:text-white transition cursor-pointer disabled:opacity-40">
                                − Dar baixa
                              </button>
                            </div>
                            <p className="text-xs text-zinc-600">
                              &quot;Adicionar&quot; para devolução/troco. &quot;Dar baixa&quot; quando você devolveu o dinheiro em espécie.
                            </p>
                          </div>

                          {haverExtrato.length > 0 && (
                            <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto">
                              {haverExtrato.map(l => (
                                <div key={l.id} className="flex items-center justify-between gap-2 text-xs">
                                  <span className="text-zinc-400 truncate">
                                    {new Date(l.created_at).toLocaleDateString('pt-BR')} · {l.descricao ?? l.tipo}
                                  </span>
                                  <span className={`font-semibold shrink-0 ${Number(l.valor) > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                    {Number(l.valor) > 0 ? '+' : ''}
                                    {Number(l.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })()}

                {loadingHistorico ? (
                  <p className="text-sm text-zinc-500 text-center py-10">Carregando...</p>
                ) : (() => {
                  type Prod = ProdutoHistorico
                  const compras = historicoVendas.filter(v => {
                    const prods = Array.isArray(v.produtos) ? v.produtos as Prod[] : []
                    return prods.length > 0
                  })
                  const totalRecebido = historicoVendas.reduce((s, v) => s + Number(v.valor), 0)
                  const today = hojeLoja()
                  return (
                    <>
                      {/* Resumo */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="bg-zinc-800/60 border border-zinc-700/60 rounded-xl px-4 py-3">
                          <p className="text-xs text-zinc-500 font-semibold uppercase tracking-wider">Compras</p>
                          <p className="text-xl font-bold mt-0.5">{compras.length}</p>
                        </div>
                        <div className="bg-zinc-800/60 border border-zinc-700/60 rounded-xl px-4 py-3">
                          <p className="text-xs text-zinc-500 font-semibold uppercase tracking-wider">Total recebido</p>
                          <p className="text-xl font-bold text-emerald-400 mt-0.5">{formatBRL(totalRecebido)}</p>
                        </div>
                      </div>

                      {/* Score de bom pagador + limite de crediário */}
                      {(() => {
                        const sc = scorePagador(historicoCrediarios, today)
                        const lim = limiteCrediario(sc, limiteManualCliente)
                        return (
                          <div className="flex flex-col gap-2">
                            <ScorePagadorBloco score={sc} limite={lim} />
                            <div className="flex items-center gap-2 flex-wrap">
                              <label className="text-xs text-zinc-500">Limite manual (opcional)</label>
                              <div className="relative">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-zinc-500">R$</span>
                                <input
                                  value={limiteEditando}
                                  onChange={e => setLimiteEditando(e.target.value)}
                                  inputMode="decimal"
                                  placeholder="sugerido"
                                  className="w-28 bg-zinc-800 border border-zinc-700 rounded-lg pl-8 pr-2 py-1.5 text-sm text-white outline-none focus:border-[#C79A54] [color-scheme:dark]"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={salvarLimiteManual}
                                disabled={salvandoLimite}
                                className="text-xs font-semibold text-zinc-200 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-lg px-3 py-1.5 transition cursor-pointer disabled:opacity-50"
                              >
                                {salvandoLimite ? 'Salvando…' : 'Salvar limite'}
                              </button>
                              <span className="text-[11px] text-zinc-600">vazio = sugestão pelo comportamento</span>
                            </div>
                          </div>
                        )
                      })()}

                      {/* Crediários em aberto */}
                      {historicoCrediarios.filter(c => c.status === 'aberto').length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-amber-400 uppercase tracking-wider mb-2">Crediário em Aberto</p>
                          <div className="flex flex-col gap-3">
                            {historicoCrediarios.filter(c => c.status === 'aberto').map(cr => {
                              const restante = saldoCrediario(cr)
                              return (
                                <div key={cr.id} className="bg-amber-500/5 border border-amber-500/20 rounded-xl overflow-hidden">
                                  <div className="flex items-center justify-between px-4 py-3 border-b border-amber-500/10">
                                    <p className="text-sm font-medium">
                                      {cr.num_parcelas}x de {formatBRL((Number(cr.valor_total) - Number(cr.valor_entrada)) / cr.num_parcelas)}
                                      {cr.valor_entrada > 0 && <span className="text-zinc-500 text-xs"> · entrada {formatBRL(cr.valor_entrada)}</span>}
                                    </p>
                                    <p className="text-sm font-bold text-amber-400">{formatBRL(restante)} restante</p>
                                  </div>
                                  <div className="divide-y divide-amber-500/10">
                                    {[...cr.parcelas_crediario].sort((a, b) => a.numero - b.numero).map(p => {
                                      const abrindo = pagandoParcelaCliente?.parcelaId === p.id
                                      const saldo = saldoParcela(p)
                                      const jaPago = pagoParcela(p)
                                      return (
                                        <div key={p.id} className={p.pago ? 'opacity-40' : ''}>
                                          <div className="flex items-center justify-between px-4 py-2.5">
                                            <div>
                                              <p className="text-sm font-medium">
                                                Parcela {p.numero} · {formatBRL(p.valor)}
                                                {!p.pago && jaPago > 0 && (
                                                  <span className="text-xs text-emerald-400"> · já pagou {formatBRL(jaPago)}, falta {formatBRL(saldo)}</span>
                                                )}
                                              </p>
                                              <p className={`text-xs mt-0.5 ${p.pago ? 'text-emerald-400' : p.data_vencimento < today ? 'text-red-400' : 'text-zinc-500'}`}>
                                                {p.pago ? `Paga em ${formatDate(p.data_pagamento ?? p.data_vencimento)}` : p.data_vencimento < today ? `Atrasada · venceu ${formatDate(p.data_vencimento)}` : `Vence ${formatDate(p.data_vencimento)}`}
                                              </p>
                                            </div>
                                            {!p.pago && !abrindo && (
                                              <button
                                                onClick={() => setPagandoParcelaCliente({ crediarioId: cr.id, parcelaId: p.id })}
                                                className="text-xs font-semibold text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-lg px-3 py-1.5 transition cursor-pointer shrink-0"
                                              >
                                                Receber
                                              </button>
                                            )}
                                            {p.pago && <span className="text-xs text-emerald-500 flex items-center gap-1"><IconCheck size={12} /> Pago</span>}
                                          </div>
                                          {abrindo && (
                                            <div className="px-4 pb-3">
                                              <ReceberParcelaForm
                                                saldoParcela={saldo}
                                                saldoCrediario={restante}
                                                onCancel={() => setPagandoParcelaCliente(null)}
                                                onConfirm={dados => handleReceberParcelaCliente(cr.id, p.id, dados)}
                                              />
                                            </div>
                                          )}
                                        </div>
                                      )
                                    })}
                                  </div>
                                  <HistoricoPagamentos
                                    pagamentos={pagamentosCliente.filter(pg => pg.crediario_id === cr.id)}
                                    onEstornar={handleEstornarPagamentoCliente}
                                  />
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {/* Pagamentos de crediários já quitados (livro completo) */}
                      {pagamentosCliente.some(pg =>
                        !historicoCrediarios.some(c => c.id === pg.crediario_id && c.status === 'aberto')) && (
                        <div className="bg-zinc-800/40 border border-zinc-700/60 rounded-xl overflow-hidden">
                          <HistoricoPagamentos
                            pagamentos={pagamentosCliente.filter(pg =>
                              !historicoCrediarios.some(c => c.id === pg.crediario_id && c.status === 'aberto'))}
                            onEstornar={handleEstornarPagamentoCliente}
                          />
                        </div>
                      )}

                      {/* Lista de compras detalhada */}
                      <div>
                        <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-2">Compras</p>
                        {compras.length === 0 ? (
                          <p className="text-sm text-zinc-500 text-center py-6">Nenhuma compra com produtos registrada.</p>
                        ) : (
                          <div className="flex flex-col gap-3">
                            {compras.map(v => {
                              const prods = (Array.isArray(v.produtos) ? v.produtos : []) as Prod[]
                              const fpParts = v.forma_pagamento?.includes('+')
                                ? v.forma_pagamento.split('+').map(s => {
                                    const [m] = s.split(':')
                                    return labelMetodo(m ?? '')
                                  }).join(' + ')
                                : labelPagamento(v.forma_pagamento)
                              return (
                                <div key={v.id} className="bg-zinc-800/40 border border-zinc-700/60 rounded-xl overflow-hidden">
                                  {/* Cabeçalho da venda */}
                                  <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-700/50">
                                    <div>
                                      <p className="text-sm font-semibold">{formatDate(v.data_venda)}</p>
                                      <p className="text-xs text-zinc-500 mt-0.5">{fpParts}</p>
                                    </div>
                                    <p className="text-base font-bold text-emerald-400">{formatBRL(Number(v.valor))}</p>
                                  </div>

                                  {/* Produtos */}
                                  <div className="divide-y divide-zinc-800/60">
                                    {prods.map((p, i) => {
                                      const linha = p.preco_unitario
                                        ? p.preco_unitario * p.qtd * (1 - (p.desconto ?? 0) / 100)
                                        : null
                                      const inner = (
                                        <div className="flex items-start justify-between gap-3 px-4 py-3">
                                          <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                              <p className="text-sm font-semibold text-white">{p.nome}</p>
                                              {p.tamanho && (
                                                <span className="text-xs bg-zinc-700/70 text-zinc-300 px-1.5 py-0.5 rounded">
                                                  {p.tamanho}
                                                </span>
                                              )}
                                              {p.estoque_id && (
                                                <span className="text-xs text-[#C79A54]">Ver no estoque ↗</span>
                                              )}
                                            </div>
                                            <div className="flex items-center gap-3 mt-1 flex-wrap">
                                              <span className="text-xs text-zinc-500">Qtd: {p.qtd}</span>
                                              {p.preco_unitario && (
                                                <span className="text-xs text-zinc-500">{formatBRL(p.preco_unitario)} un.</span>
                                              )}
                                              {p.desconto && p.desconto > 0 ? (
                                                <span className="text-xs text-amber-400">-{p.desconto}% desc.</span>
                                              ) : null}
                                            </div>
                                          </div>
                                          {linha != null && (
                                            <p className="text-sm font-bold text-zinc-200 shrink-0">{formatBRL(linha)}</p>
                                          )}
                                        </div>
                                      )
                                      return p.estoque_id ? (
                                        <Link
                                          key={i}
                                          href={`/estoque/${p.estoque_id}/editar`}
                                          className="block hover:bg-zinc-700/30 transition"
                                        >
                                          {inner}
                                        </Link>
                                      ) : (
                                        <div key={i}>{inner}</div>
                                      )
                                    })}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    </>
                  )
                })()}
              </div>
            )}

            {/* Drawer body — aba IA */}
            {editing && drawerTab === 'ia' && (
              <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5">
                {loadingInsight ? (
                  <p className="text-sm text-zinc-500 text-center py-10">Carregando...</p>
                ) : !insightCliente ? (
                  <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
                    <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center">
                      <span className="text-2xl">🤖</span>
                    </div>
                    <p className="text-sm font-medium text-zinc-300">Ainda sem análise</p>
                    <p className="text-xs text-zinc-500 max-w-[220px]">Clique abaixo para calcular agora ou aguarde o cron das 9h.</p>
                    <button
                      onClick={() => editing && calcularInsight(editing)}
                      disabled={calculandoInsight}
                      className="mt-2 px-4 py-2 bg-[#C79A54] hover:bg-[#5585FF] disabled:opacity-50 text-[#16151A] text-sm font-medium rounded-xl transition cursor-pointer"
                    >
                      {calculandoInsight ? 'Calculando...' : '⚡ Calcular agora'}
                    </button>
                  </div>
                ) : (() => {
                  const ins = insightCliente
                  const classificacao = ins.classificacao as string | null
                  const tendencia = ins.tendencia as string | null
                  const totalGasto = Number(ins.total_gasto ?? 0)
                  const qtdCompras = Number(ins.qtd_compras ?? 0)
                  const ticketMedio = Number(ins.ticket_medio ?? 0)
                  const diasSem = Number(ins.dias_sem_comprar ?? 0)
                  const ritmo = ins.ritmo_compra_dias as number | null
                  const mesPico = ins.mes_pico as string | null
                  const marcas = (ins.marcas_favoritas as string[] | null) ?? []
                  const tamanhos = (ins.tamanhos as string[] | null) ?? []

                  const classMap: Record<string, { label: string; cor: string }> = {
                    vip:       { label: 'VIP', cor: 'text-yellow-400 bg-yellow-400/10 border-yellow-400/30' },
                    frequente: { label: 'Frequente', cor: 'text-[#C79A54] bg-[#C79A54]/10 border-[#C79A54]/30' },
                    ocasional: { label: 'Ocasional', cor: 'text-zinc-300 bg-zinc-700/40 border-zinc-600/30' },
                    inativo:   { label: 'Inativo', cor: 'text-red-400 bg-red-400/10 border-red-400/30' },
                  }
                  const tendMap: Record<string, { label: string; emoji: string }> = {
                    aquecendo:   { label: 'Aquecendo', emoji: '🔥' },
                    estavel:     { label: 'Estável', emoji: '✅' },
                    esfriando:   { label: 'Esfriando', emoji: '❄️' },
                    desaparecendo: { label: 'Sumindo', emoji: '⚠️' },
                  }

                  const cls = classificacao ? classMap[classificacao] : null
                  const tend = tendencia ? tendMap[tendencia] : null

                  const mesesPt: Record<string, string> = {
                    '01':'Janeiro','02':'Fevereiro','03':'Março','04':'Abril',
                    '05':'Maio','06':'Junho','07':'Julho','08':'Agosto',
                    '09':'Setembro','10':'Outubro','11':'Novembro','12':'Dezembro',
                  }
                  const mesPicoLabel = mesPico ? mesesPt[mesPico.slice(5)] ?? mesPico : null

                  return (
                    <div className="space-y-4">
                      {/* Classificação + Tendência */}
                      <div className="flex gap-2 flex-wrap">
                        {cls && (
                          <span className={`text-xs font-semibold px-3 py-1 rounded-full border ${cls.cor}`}>{cls.label}</span>
                        )}
                        {tend && (
                          <span className="text-xs font-medium px-3 py-1 rounded-full border border-zinc-700 text-zinc-300 bg-zinc-800">
                            {tend.emoji} {tend.label}
                          </span>
                        )}
                        {diasSem > 0 && (
                          <span className={`text-xs font-medium px-3 py-1 rounded-full border ${diasSem > (ritmo ?? 60) * 1.4 ? 'text-red-400 bg-red-400/10 border-red-400/30' : 'border-zinc-700 text-zinc-400 bg-zinc-800'}`}>
                            {diasSem}d sem comprar
                          </span>
                        )}
                      </div>

                      {/* Números */}
                      <div className="grid grid-cols-3 gap-3">
                        <div className="bg-zinc-800/60 border border-zinc-700/40 rounded-xl p-3 text-center">
                          <p className="text-lg font-bold text-white">{qtdCompras}</p>
                          <p className="text-xs text-zinc-500 mt-0.5">compras</p>
                        </div>
                        <div className="bg-zinc-800/60 border border-zinc-700/40 rounded-xl p-3 text-center">
                          <p className="text-lg font-bold text-white">R${totalGasto.toFixed(0)}</p>
                          <p className="text-xs text-zinc-500 mt-0.5">total gasto</p>
                        </div>
                        <div className="bg-zinc-800/60 border border-zinc-700/40 rounded-xl p-3 text-center">
                          <p className="text-lg font-bold text-white">R${ticketMedio.toFixed(0)}</p>
                          <p className="text-xs text-zinc-500 mt-0.5">ticket médio</p>
                        </div>
                      </div>

                      {/* O que a IA aprendeu */}
                      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold text-[#00D4AA] uppercase tracking-wider">O que a IA aprendeu</p>
                          <button
                            onClick={() => editing && calcularInsight(editing)}
                            disabled={calculandoInsight}
                            className="text-[10px] text-zinc-500 hover:text-zinc-300 disabled:opacity-40 transition cursor-pointer"
                          >
                            {calculandoInsight ? 'Calculando...' : '↺ Atualizar'}
                          </button>
                        </div>
                        <div className="space-y-2">
                          {ritmo && (
                            <div className="flex items-start gap-2">
                              <span className="text-base">🔄</span>
                              <p className="text-sm text-zinc-300">Compra a cada <span className="text-white font-medium">~{ritmo} dias</span></p>
                            </div>
                          )}
                          {mesPicoLabel && (
                            <div className="flex items-start gap-2">
                              <span className="text-base">📅</span>
                              <p className="text-sm text-zinc-300">Pico de compras em <span className="text-white font-medium">{mesPicoLabel}</span></p>
                            </div>
                          )}
                          {marcas.length > 0 && (
                            <div className="flex items-start gap-2">
                              <span className="text-base">🏷️</span>
                              <p className="text-sm text-zinc-300">Marcas favoritas: <span className="text-white font-medium">{marcas.join(', ')}</span></p>
                            </div>
                          )}
                          {tamanhos.length > 0 && (
                            <div className="flex items-start gap-2">
                              <span className="text-base">📏</span>
                              <p className="text-sm text-zinc-300">Tamanhos: <span className="text-white font-medium">{tamanhos.join(', ')}</span></p>
                            </div>
                          )}
                          {!ritmo && !mesPicoLabel && marcas.length === 0 && (
                            <p className="text-sm text-zinc-500">Ainda coletando padrões de comportamento...</p>
                          )}
                        </div>
                      </div>

                      {/* Alerta de risco */}
                      {ritmo && diasSem > ritmo * 1.4 && (
                        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4">
                          <p className="text-sm font-medium text-red-400">⚠️ Fora do ritmo</p>
                          <p className="text-xs text-red-300/70 mt-1">
                            Esse cliente compra a cada ~{ritmo} dias mas está há {diasSem} dias sem aparecer. Hora de entrar em contato.
                          </p>
                        </div>
                      )}
                    </div>
                  )
                })()}
              </div>
            )}

            {/* Drawer body — aba Cadastro */}
            {(!editing || drawerTab === 'dados') && (
            <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-6 flex flex-col gap-5">

              <Field label="Nome *">
                <input
                  type="text"
                  value={form.nome}
                  onChange={field('nome')}
                  placeholder="Nome completo"
                  className={INPUT}
                />
              </Field>

              <Field label="Telefone">
                <input
                  type="tel"
                  value={form.telefone}
                  onChange={field('telefone')}
                  placeholder="(11) 99999-9999"
                  className={INPUT}
                />
              </Field>

              <Field label="Gênero">
                <div className="flex gap-2">
                  {(['M', 'F'] as const).map(g => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setForm(f => {
                        const next = f.genero === g ? '' : g
                        return { ...f, genero: next, tamanho_calca: '', tamanho_tenis: '' }
                      })}
                      className={`flex-1 py-2.5 rounded-lg text-sm font-medium border transition cursor-pointer ${
                        form.genero === g
                          ? g === 'M'
                            ? 'bg-blue-500/20 border-blue-500/50 text-blue-300'
                            : 'bg-pink-500/20 border-pink-500/50 text-pink-300'
                          : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-600'
                      }`}
                    >
                      {g === 'M' ? 'Masculino' : 'Feminino'}
                    </button>
                  ))}
                </div>
              </Field>

              {/* Tamanhos — dinâmico por gênero */}
              {(() => {
                const sc = sizeConfig(form.genero, lojaConfig)
                return (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium text-zinc-300">Tamanhos <span className="text-xs font-normal text-zinc-500">(pode escolher até 2)</span></p>
                    <div className="flex flex-col gap-3">
                      <Field label={sc.topLabel}>
                        <SizeChips options={sc.topOpts} value={form.tamanho_camiseta} onChange={v => setForm(f => ({ ...f, tamanho_camiseta: v }))} />
                      </Field>
                      <Field label={sc.calcaLabel}>
                        <SizeChips options={sc.calcaOpts} value={form.tamanho_calca} onChange={v => setForm(f => ({ ...f, tamanho_calca: v }))} />
                      </Field>
                      {sc.showTenis && (
                        <Field label={sc.tenisLabel}>
                          <SizeChips options={sc.tenisOpts} value={form.tamanho_tenis} onChange={v => setForm(f => ({ ...f, tamanho_tenis: v }))} />
                        </Field>
                      )}
                    </div>
                    {form.genero === 'F' && !(lojaConfig?.vende_feminino ?? false) && (
                      <p className="text-xs text-zinc-600">Calçado feminino não ativado nas configurações da loja.</p>
                    )}
                  </div>
                )
              })()}

              <Field label="E-mail">
                <input
                  type="email"
                  value={form.email}
                  onChange={field('email')}
                  placeholder="email@exemplo.com"
                  className={INPUT}
                />
              </Field>

              <Field label="CPF">
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.cpf}
                  onChange={e => {
                    const d = e.target.value.replace(/\D/g, '').slice(0, 11)
                    const masked = d
                      .replace(/(\d{3})(\d)/, '$1.$2')
                      .replace(/(\d{3})(\d)/, '$1.$2')
                      .replace(/(\d{3})(\d{1,2})$/, '$1-$2')
                    setForm(f => ({ ...f, cpf: masked }))
                  }}
                  placeholder="000.000.000-00"
                  className={INPUT}
                />
              </Field>

              <div className="grid grid-cols-2 gap-4">
                <Field label="Data de Nascimento">
                  <input
                    type="date"
                    value={form.data_nascimento}
                    onChange={field('data_nascimento')}
                    className={INPUT}
                  />
                </Field>
                <Field label="Dia do Pagamento">
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={form.dia_pagamento}
                    onChange={field('dia_pagamento')}
                    placeholder="1 – 31"
                    className={INPUT}
                  />
                </Field>
              </div>

              <Field label="Observações">
                <textarea
                  value={form.observacoes}
                  onChange={field('observacoes')}
                  placeholder="Anotações sobre o cliente..."
                  rows={4}
                  className={`${INPUT} resize-none`}
                />
              </Field>

              <Field label="Compra para">
                <select value={form.compra_para} onChange={field('compra_para')} className={`${INPUT} appearance-none px-3`}>
                  <option value="">Detecção automática (pelo histórico de presentes)</option>
                  <option value="si_mesmo">Para si mesmo(a)</option>
                  <option value="namorado">Namorado</option>
                  <option value="namorada">Namorada</option>
                  <option value="marido">Marido</option>
                  <option value="esposa">Esposa</option>
                  <option value="filhos">Filhos</option>
                  <option value="presente">Presente em geral</option>
                </select>
                <p className="text-xs text-zinc-600 mt-1">Cliente que sempre compra pra outra pessoa não entra no &ldquo;Quem chamar hoje&rdquo; comum — aparece perto de datas de presente (Natal, Namorados, Dia das Crianças...).</p>
              </Field>

              {/* Dependentes */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-zinc-300">Dependentes</p>
                  {!addingDep && !editingDepId && (
                    <button
                      type="button"
                      onClick={() => { setAddingDep(true); setDepForm({ nome: '', relacao: '', genero: '', tamanho_camiseta: '', tamanho_calca: '', tamanho_tenis: '', data_nascimento: '' }) }}
                      className="text-xs text-[#C79A54] hover:text-[#E0B36A] transition cursor-pointer"
                    >
                      + Adicionar
                    </button>
                  )}
                </div>

                {dependentes.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {dependentes.map(dep => (
                      <div key={dep.id}>
                        {editingDepId === dep.id ? null : (
                          <div className="flex items-center justify-between bg-zinc-800/60 border border-zinc-700/60 rounded-xl px-3 py-2.5">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-white">{dep.nome}</p>
                              <p className="text-xs text-zinc-500 capitalize">
                                {dep.relacao} · {dep.genero === 'M' ? 'Masculino' : 'Feminino'}
                                {dep.tamanho_camiseta && ` · ${dep.genero === 'F' ? 'Blusa' : 'Cam'} ${dep.tamanho_camiseta}`}
                                {dep.tamanho_calca && ` · Cal ${dep.tamanho_calca}`}
                                {dep.tamanho_tenis && ` · ${dep.genero === 'F' ? 'Calç' : 'Tên'} ${dep.tamanho_tenis}`}
                              </p>
                            </div>
                            <div className="flex gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDepId(dep.id)
                                  setAddingDep(false)
                                  setDepForm({
                                    nome: dep.nome,
                                    relacao: dep.relacao,
                                    genero: dep.genero,
                                    tamanho_camiseta: dep.tamanho_camiseta ?? '',
                                    tamanho_calca: dep.tamanho_calca ?? '',
                                    tamanho_tenis: dep.tamanho_tenis ?? '',
                                    data_nascimento: dep.data_nascimento ?? '',
                                  })
                                }}
                                className="p-1.5 text-zinc-500 hover:text-[#C79A54] hover:bg-[#C79A54]/10 rounded-lg transition cursor-pointer"
                              >
                                <IconEdit />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDependentes(ds => ds.filter(d => d.id !== dep.id))}
                                className="p-1.5 text-zinc-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition cursor-pointer"
                              >
                                <IconTrash />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {(addingDep || editingDepId) && (
                  <div className="bg-zinc-800/40 border border-zinc-700/60 rounded-xl p-4 flex flex-col gap-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-zinc-400">Nome *</label>
                        <input
                          type="text"
                          value={depForm.nome}
                          onChange={e => setDepForm(f => ({ ...f, nome: e.target.value }))}
                          placeholder="Nome"
                          className={INPUT}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-zinc-400">Relação *</label>
                        <select
                          value={depForm.relacao}
                          onChange={e => setDepForm(f => ({ ...f, relacao: e.target.value as Dependente['relacao'] }))}
                          className={`${INPUT} appearance-none px-3`}
                        >
                          <option value="">Selecionar...</option>
                          <option value="marido">Marido</option>
                          <option value="pai">Pai</option>
                          <option value="filho">Filho</option>
                          <option value="filha">Filha</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="text-xs text-zinc-400 block mb-1">Gênero *</label>
                      <div className="flex gap-2">
                        {(['M', 'F'] as const).map(g => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => setDepForm(f => {
                              const next = f.genero === g ? '' : g
                              return { ...f, genero: next, tamanho_calca: '', tamanho_tenis: '' }
                            })}
                            className={`flex-1 py-2 rounded-lg text-sm font-medium border transition cursor-pointer ${
                              depForm.genero === g
                                ? g === 'M'
                                  ? 'bg-blue-500/20 border-blue-500/50 text-blue-300'
                                  : 'bg-pink-500/20 border-pink-500/50 text-pink-300'
                                : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-600'
                            }`}
                          >
                            {g === 'M' ? 'Masculino' : 'Feminino'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(() => {
                      const sc = sizeConfig(depForm.genero, lojaConfig)
                      return (
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-col gap-1">
                            <label className="text-xs text-zinc-400">{sc.topLabel}</label>
                            <SizeChips small options={sc.topOpts} value={depForm.tamanho_camiseta} onChange={v => setDepForm(f => ({ ...f, tamanho_camiseta: v }))} />
                          </div>
                          <div className="flex flex-col gap-1">
                            <label className="text-xs text-zinc-400">{sc.calcaLabel}</label>
                            <SizeChips small options={sc.calcaOpts} value={depForm.tamanho_calca} onChange={v => setDepForm(f => ({ ...f, tamanho_calca: v }))} />
                          </div>
                          {sc.showTenis && (
                            <div className="flex flex-col gap-1">
                              <label className="text-xs text-zinc-400">{sc.tenisLabel}</label>
                              <SizeChips small options={sc.tenisOpts} value={depForm.tamanho_tenis} onChange={v => setDepForm(f => ({ ...f, tamanho_tenis: v }))} />
                            </div>
                          )}
                        </div>
                      )
                    })()}

                    <div className="flex flex-col gap-1">
                      <label className="text-xs text-zinc-400">Data de Nascimento</label>
                      <input
                        type="date"
                        value={depForm.data_nascimento}
                        onChange={e => setDepForm(f => ({ ...f, data_nascimento: e.target.value }))}
                        className={INPUT}
                      />
                    </div>

                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAddingDep(false)
                          setEditingDepId(null)
                          setDepForm({ nome: '', relacao: '' as Dependente['relacao'] | '', genero: '' as 'M' | 'F' | '', tamanho_camiseta: '', tamanho_calca: '', tamanho_tenis: '', data_nascimento: '' })
                        }}
                        className="flex-1 text-sm text-zinc-400 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-lg py-2 transition cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!depForm.nome.trim() || !depForm.relacao || !depForm.genero) return
                          if (editingDepId) {
                            setDependentes(ds => ds.map(d => d.id === editingDepId ? {
                              ...d,
                              nome: depForm.nome.trim(),
                              relacao: depForm.relacao as Dependente['relacao'],
                              genero: depForm.genero as 'M' | 'F',
                              tamanho_camiseta: depForm.tamanho_camiseta || undefined,
                              tamanho_calca: depForm.tamanho_calca || undefined,
                              tamanho_tenis: depForm.tamanho_tenis || undefined,
                              data_nascimento: depForm.data_nascimento || undefined,
                            } : d))
                            setEditingDepId(null)
                          } else {
                            const newDep: Dependente = {
                              id: `dep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                              nome: depForm.nome.trim(),
                              relacao: depForm.relacao as Dependente['relacao'],
                              genero: depForm.genero as 'M' | 'F',
                              tamanho_camiseta: depForm.tamanho_camiseta || undefined,
                              tamanho_calca: depForm.tamanho_calca || undefined,
                              tamanho_tenis: depForm.tamanho_tenis || undefined,
                              data_nascimento: depForm.data_nascimento || undefined,
                            }
                            setDependentes(ds => [...ds, newDep])
                            setAddingDep(false)
                          }
                          setDepForm({ nome: '', relacao: '' as Dependente['relacao'] | '', genero: '' as 'M' | 'F' | '', tamanho_camiseta: '', tamanho_calca: '', tamanho_tenis: '', data_nascimento: '' })
                        }}
                        className="flex-1 text-sm font-semibold bg-[#C79A54] hover:bg-[#C79A54] rounded-lg py-2 transition cursor-pointer"
                      >
                        {editingDepId ? 'Salvar' : 'Adicionar'}
                      </button>
                    </div>
                  </div>
                )}

                {dependentes.length === 0 && !addingDep && !editingDepId && (
                  <p className="text-xs text-zinc-600">Nenhum dependente. Ex: marido, pai, filho.</p>
                )}
              </div>

              {formError && (
                <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-2.5">
                  {formError}
                </p>
              )}
            </div>
            )}

            {/* Drawer footer — só na aba Cadastro */}
            {(!editing || drawerTab === 'dados') && (
            <div className="px-6 py-4 border-t border-zinc-800 flex gap-3 shrink-0">
              <button
                onClick={closeDrawer}
                className="flex-1 text-sm text-zinc-300 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-lg py-2.5 transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex-1 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-60 disabled:cursor-not-allowed rounded-lg py-2.5 transition cursor-pointer"
              >
                {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Adicionar Cliente'}
              </button>
            </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/* ── Importar clientes por "cola aí" (IA lê qualquer formato) ── */
type ClientePreview = {
  nome: string; telefone: string | null; genero: string | null
  tamanho_camiseta: string | null; tamanho_calca: string | null; tamanho_tenis: string | null
  data_nascimento: string | null
}

function ColarListaModal({ onClose, onDone }: { onClose: () => void; onDone: (inseridos: number, duplicados: number) => void }) {
  const [texto, setTexto] = useState('')
  const [lendo, setLendo] = useState(false)
  const [preview, setPreview] = useState<ClientePreview[] | null>(null)
  const [importando, setImportando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function ler() {
    if (!texto.trim() || lendo) return
    setLendo(true); setErro(null)
    try {
      const res = await fetch('/api/clientes/importar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto }),
      })
      const data = await res.json()
      if (!data.ok) { setErro(data.erro ?? 'Não consegui ler a lista.'); return }
      if (!data.clientes?.length) { setErro('Nenhum cliente encontrado no texto.'); return }
      setPreview(data.clientes)
    } catch { setErro('Erro de conexão.') } finally { setLendo(false) }
  }

  async function importar() {
    if (!preview?.length || importando) return
    setImportando(true); setErro(null)
    try {
      const res = await fetch('/api/clientes/importar/confirmar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientes: preview }),
      })
      const data = await res.json()
      if (!data.ok) { setErro(data.erro ?? 'Falha ao importar.'); return }
      onDone(data.inseridos ?? 0, data.duplicados ?? 0)
    } catch { setErro('Erro de conexão.') } finally { setImportando(false) }
  }

  function upd(i: number, campo: keyof ClientePreview, valor: string) {
    setPreview(prev => prev ? prev.map((c, j) => j === i ? { ...c, [campo]: valor || null } : c) : prev)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-black/60 p-0 lg:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="w-full lg:max-w-2xl bg-zinc-900 border border-zinc-700 rounded-t-2xl lg:rounded-2xl flex flex-col max-h-[88dvh]">
        <div className="p-4 border-b border-zinc-800 shrink-0 flex items-center justify-between">
          <div>
            <p className="text-base font-bold text-white">📋 Importar clientes</p>
            <p className="text-[11px] text-zinc-500 mt-0.5">Cola a lista de qualquer jeito — a IA organiza e você revisa.</p>
          </div>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-300 cursor-pointer">✕</button>
        </div>

        <div className="flex-1 overflow-y-auto min-h-0 p-4">
          {!preview ? (
            <>
              <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={10}
                placeholder={"Cola aqui do Excel, do caderno, dos contatos...\nEx:\nJoão Silva  77 99999-8888  M  camiseta G  calça 40\nMaria Souza  (77) 98888-7777  aniversário 12/05"}
                className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2.5 text-sm text-zinc-200 resize-y focus:outline-none focus:border-[#C79A54] [color-scheme:dark]" />
              <p className="text-[11px] text-zinc-600 mt-1.5">A IA identifica nome, telefone, gênero (pelo nome), tamanhos e aniversário. Você revisa antes de salvar.</p>
            </>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-zinc-400 mb-1">{preview.length} cliente(s) — revise e corrija o que precisar:</p>
              {preview.map((c, i) => (
                <div key={i} className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-2 flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <input value={c.nome} onChange={e => upd(i, 'nome', e.target.value)} placeholder="nome"
                      className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 focus:outline-none focus:border-[#C79A54]" />
                    <select value={c.genero ?? ''} onChange={e => upd(i, 'genero', e.target.value)}
                      className="bg-zinc-900 border border-zinc-700 rounded px-1.5 py-1 text-xs text-zinc-200 [color-scheme:dark]">
                      <option value="">?</option><option value="M">M</option><option value="F">F</option>
                    </select>
                    <button onClick={() => setPreview(prev => prev ? prev.filter((_, j) => j !== i) : prev)}
                      className="text-zinc-500 hover:text-red-300 text-xs px-1 cursor-pointer">✕</button>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <input value={c.telefone ?? ''} onChange={e => upd(i, 'telefone', e.target.value)} placeholder="telefone"
                      className="w-32 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-300 focus:outline-none focus:border-[#C79A54]" />
                    <input value={c.tamanho_camiseta ?? ''} onChange={e => upd(i, 'tamanho_camiseta', e.target.value)} placeholder="camisa"
                      className="w-16 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-300 focus:outline-none focus:border-[#C79A54]" />
                    <input value={c.tamanho_calca ?? ''} onChange={e => upd(i, 'tamanho_calca', e.target.value)} placeholder="calça"
                      className="w-16 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-300 focus:outline-none focus:border-[#C79A54]" />
                    <input value={c.tamanho_tenis ?? ''} onChange={e => upd(i, 'tamanho_tenis', e.target.value)} placeholder="pé"
                      className="w-14 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-300 focus:outline-none focus:border-[#C79A54]" />
                    <input value={c.data_nascimento ?? ''} onChange={e => upd(i, 'data_nascimento', e.target.value)} placeholder="nasc AAAA-MM-DD"
                      className="w-36 bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-300 focus:outline-none focus:border-[#C79A54]" />
                  </div>
                </div>
              ))}
            </div>
          )}
          {erro && <p className="text-xs text-red-300 mt-2">{erro}</p>}
        </div>

        <div className="p-4 border-t border-zinc-800 shrink-0 flex gap-2">
          {!preview ? (
            <button onClick={ler} disabled={!texto.trim() || lendo}
              className="flex-1 py-2.5 bg-[#C79A54] hover:bg-[#C79A54] disabled:opacity-50 text-[#16151A] rounded-xl text-sm font-bold transition cursor-pointer">
              {lendo ? 'Lendo a lista...' : '✨ Ler lista'}
            </button>
          ) : (
            <>
              <button onClick={() => { setPreview(null); setErro(null) }} disabled={importando}
                className="px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-xl text-sm transition cursor-pointer">← Voltar</button>
              <button onClick={importar} disabled={importando || !preview.length}
                className="flex-1 py-2.5 bg-[#C79A54] hover:bg-[#C79A54] disabled:opacity-50 text-[#16151A] rounded-xl text-sm font-bold transition cursor-pointer">
                {importando ? 'Importando...' : `Importar ${preview.length} cliente(s)`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
