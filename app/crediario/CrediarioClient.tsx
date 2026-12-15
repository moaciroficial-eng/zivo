'use client'

/* Setor Crediário: lista por urgência (atrasados, vencendo hoje, esta
   semana), busca por cliente e ficha da dívida com peças, entrada,
   parcelas, histórico de pagamentos, saldo, score e limite. Receber e
   quitar usam a mesma transação de Vendas/Clientes (receber_crediario)
   com a data em que o cliente pagou de verdade; depois de receber, o
   recibo sai pronto pra mandar no WhatsApp. */

import { useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  classificarUrgencia, hojeLoja, limiteCrediario, pagoParcela, rotuloForma,
  saldoCrediario, saldoParcela, scorePagador, telefoneWhatsApp,
  textoReciboCrediario, totalAReceber,
  type ParcelaCrediario, type UrgenciaCrediario,
} from '@/lib/crediario'
import {
  HistoricoPagamentos, MSG_MIGRATION_PENDENTE, ReceberParcelaForm,
  ScorePagadorBloco, erroMigrationPendente, formatBRL, formatDataBR,
  type PagamentoLivro,
} from '@/app/components/crediario/CrediarioUI'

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
  parcelas_crediario: ParcelaCrediario[]
}

type Cliente = { id: string; nome: string; telefone: string | null }
type Peca = { nome: string; qtd: number; tamanho?: string }
type Filtro = 'todos' | UrgenciaCrediario

const GAVETAS: { chave: UrgenciaCrediario; titulo: string; cor: string }[] = [
  { chave: 'atrasado', titulo: '🔴 Atrasados', cor: 'text-red-400' },
  { chave: 'hoje', titulo: '🟠 Vencendo hoje', cor: 'text-orange-300' },
  { chave: 'semana', titulo: '🟡 Esta semana', cor: 'text-amber-300' },
  { chave: 'depois', titulo: '⚪ Mais pra frente', cor: 'text-zinc-400' },
  { chave: 'quitado', titulo: '✅ Quitados', cor: 'text-emerald-400' },
]

const semAcento = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export default function CrediarioClient({
  user, initialCrediarios, clientes, limitePorCliente, initialPagamentos,
  pecasPorVenda, nomeLoja, modo = 'dono',
}: {
  user: { id: string; email: string }
  initialCrediarios: CrediarioItem[]
  clientes: Cliente[]
  limitePorCliente: Record<string, number | null>
  initialPagamentos: PagamentoLivro[]
  pecasPorVenda: Record<string, Peca[]>
  nomeLoja: string | null
  modo?: 'dono' | 'funcionaria'
}) {
  const supabase = createClient()
  const hoje = hojeLoja()
  const [crediarios, setCrediarios] = useState(initialCrediarios)
  const [pagamentos, setPagamentos] = useState(initialPagamentos)
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null)
  const [recebendo, setRecebendo] = useState<{ parcelaId: string; quitar: boolean } | null>(null)
  const [recibo, setRecibo] = useState<string | null>(null)
  const [toast, setToast] = useState<{ texto: string; erro?: boolean } | null>(null)
  const fichaRef = useRef<HTMLDivElement>(null)

  function showToast(texto: string, erro = false) {
    setToast({ texto, erro })
    setTimeout(() => setToast(null), 5000)
  }

  const clientePorId = useMemo(
    () => new Map(clientes.map(c => [c.id, c])),
    [clientes],
  )

  /* Classifica cada dívida na gaveta de urgência e ordena a gaveta pela
     parcela mais urgente (vencimento mais antigo primeiro). */
  const classificados = useMemo(() => crediarios.map(c => ({
    crediario: c,
    ...classificarUrgencia(c, hoje),
  })), [crediarios, hoje])

  const abertos = classificados.filter(x => x.urgencia !== 'quitado')
  const resumo = {
    aReceber: totalAReceber(abertos.map(x => x.crediario)),
    atrasado: abertos.reduce((s, x) => s + x.valorAtrasado, 0),
    qtdAtrasados: abertos.filter(x => x.urgencia === 'atrasado').length,
    hoje: abertos.filter(x => x.urgencia === 'hoje')
      .reduce((s, x) => s + (x.proximaParcela ? saldoParcela(x.proximaParcela) : 0), 0),
    qtdHoje: abertos.filter(x => x.urgencia === 'hoje').length,
    semana: abertos.filter(x => x.urgencia === 'semana')
      .reduce((s, x) => s + (x.proximaParcela ? saldoParcela(x.proximaParcela) : 0), 0),
    qtdSemana: abertos.filter(x => x.urgencia === 'semana').length,
  }

  const termo = semAcento(busca.trim())
  const digitosBusca = busca.replace(/\D/g, '')
  const visiveis = classificados.filter(x => {
    if (filtro === 'todos' ? x.urgencia === 'quitado' : x.urgencia !== filtro) return false
    if (!termo) return true
    const cliente = x.crediario.cliente_id ? clientePorId.get(x.crediario.cliente_id) : undefined
    if (semAcento(x.crediario.cliente_nome).includes(termo)) return true
    return digitosBusca.length >= 3
      && (cliente?.telefone ?? '').replace(/\D/g, '').includes(digitosBusca)
  })

  const selecionado = crediarios.find(c => c.id === selecionadoId) ?? null
  const pagamentosSelecionado = selecionado
    ? pagamentos.filter(p => p.crediario_id === selecionado.id)
    : []

  /* Score/limite do cliente da ficha, com o histórico inteiro dele. */
  const scoreSelecionado = useMemo(() => {
    if (!selecionado?.cliente_id) return null
    const doCliente = crediarios.filter(c => c.cliente_id === selecionado.cliente_id)
    const score = scorePagador(doCliente, hoje)
    return { score, limite: limiteCrediario(score, limitePorCliente[selecionado.cliente_id]) }
  }, [selecionado, crediarios, hoje, limitePorCliente])

  function abrirFicha(id: string) {
    setSelecionadoId(id)
    setRecebendo(null)
    setRecibo(null)
    /* No celular a ficha fica abaixo da lista: rola até ela. */
    setTimeout(() => fichaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  async function recarregar() {
    const [{ data: crs }, { data: pags, error: erroPags }] = await Promise.all([
      supabase.from('crediario').select('*, parcelas_crediario(*)')
        .eq('user_id', user.id).order('created_at', { ascending: false }),
      supabase.from('crediario_pagamentos').select('*')
        .eq('user_id', user.id)
        .order('data_pagamento', { ascending: false })
        .order('registrado_em', { ascending: false }),
    ])
    if (crs) setCrediarios(crs as CrediarioItem[])
    if (!erroPags && pags) setPagamentos(pags as PagamentoLivro[])
    return (crs as CrediarioItem[] | null) ?? crediarios
  }

  /* Receber parcela ou quitar tudo: mesma transação de Vendas/Clientes.
     Quitar é receber o saldo inteiro a partir da parcela mais antiga —
     o banco distribui pras próximas e fecha o crediário. */
  async function handleReceber(dados: { valor: number; forma: string; dataPagamento: string }) {
    if (!selecionado || !recebendo) return
    const { error } = await supabase.rpc('receber_crediario', {
      p_crediario_id: selecionado.id,
      p_parcela_id: recebendo.parcelaId,
      p_valor: dados.valor,
      p_forma: dados.forma,
      p_data_pagamento: dados.dataPagamento,
      p_recebido_por: modo === 'funcionaria' ? 'Funcionária' : 'Dono',
    })
    if (error) {
      showToast(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message, true)
      return
    }
    setRecebendo(null)
    const atualizados = await recarregar()
    const atualizado = atualizados.find(c => c.id === selecionado.id)
    const saldoRestante = atualizado ? saldoCrediario(atualizado) : 0
    const proxima = atualizado
      ? classificarUrgencia(atualizado, hoje).proximaParcela
      : null
    setRecibo(textoReciboCrediario({
      nomeLoja,
      clienteNome: selecionado.cliente_nome,
      valorRecebido: dados.valor,
      forma: dados.forma,
      dataPagamento: dados.dataPagamento,
      saldoRestante,
      proximoVencimento: proxima?.data_vencimento ?? null,
    }))
    showToast(saldoRestante <= 0.005
      ? 'Crediário quitado! 🎉'
      : `Recebido ${formatBRL(dados.valor)} e lançado no faturamento.`)
  }

  async function handleEstornar(grupoId: string) {
    const { error } = await supabase.rpc('estornar_pagamento_crediario', {
      p_grupo_id: grupoId,
      p_motivo: null,
    })
    if (error) {
      showToast(erroMigrationPendente(error) ? MSG_MIGRATION_PENDENTE : error.message, true)
      return
    }
    setRecibo(null)
    await recarregar()
    showToast('Recebimento estornado — parcela reaberta.')
  }

  /* Recibo do último recebimento válido, pra reenviar quando precisar. */
  function reciboUltimoPagamento() {
    if (!selecionado) return
    const validos = pagamentosSelecionado.filter(p => !p.estornado_em)
    if (validos.length === 0) return
    const grupoId = validos[0].grupo_id
    const grupo = validos.filter(p => p.grupo_id === grupoId)
    const saldoRestante = saldoCrediario(selecionado)
    const proxima = classificarUrgencia(selecionado, hoje).proximaParcela
    setRecibo(textoReciboCrediario({
      nomeLoja,
      clienteNome: selecionado.cliente_nome,
      valorRecebido: grupo.reduce((s, p) => s + Number(p.valor), 0),
      forma: grupo[0].forma_pagamento,
      dataPagamento: grupo[0].data_pagamento,
      saldoRestante,
      proximoVencimento: proxima?.data_vencimento ?? null,
    }))
  }

  const telefoneSelecionado = selecionado?.cliente_id
    ? telefoneWhatsApp(clientePorId.get(selecionado.cliente_id)?.telefone)
    : null
  const pecasSelecionado = selecionado?.venda_id
    ? (pecasPorVenda[selecionado.venda_id] ?? [])
    : []
  const saldoSelecionado = selecionado ? saldoCrediario(selecionado) : 0
  const parcelasOrdenadas = selecionado
    ? [...selecionado.parcelas_crediario].sort((a, b) => a.numero - b.numero)
    : []
  const primeiraAberta = parcelasOrdenadas.find(p => saldoParcela(p) > 0.005) ?? null

  return (
    <div className="max-w-6xl mx-auto w-full px-4 py-6">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-white">Crediário</h1>
          <p className="text-sm text-zinc-500 mt-0.5">
            Quem deve, quanto deve e o que vence primeiro.
          </p>
        </div>
      </div>

      {/* Resumo do setor */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 px-4 py-3">
          <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">A receber</p>
          <p className="text-xl font-bold text-white mt-1">{formatBRL(resumo.aReceber)}</p>
          <p className="text-xs text-zinc-500">{abertos.length} crediário(s) aberto(s)</p>
        </div>
        <div className="rounded-2xl border border-red-500/25 bg-red-500/5 px-4 py-3">
          <p className="text-[11px] font-semibold text-red-400 uppercase tracking-wider">Atrasado</p>
          <p className="text-xl font-bold text-red-400 mt-1">{formatBRL(resumo.atrasado)}</p>
          <p className="text-xs text-zinc-500">{resumo.qtdAtrasados} cliente(s) atrasado(s)</p>
        </div>
        <div className="rounded-2xl border border-orange-500/25 bg-orange-500/5 px-4 py-3">
          <p className="text-[11px] font-semibold text-orange-300 uppercase tracking-wider">Vence hoje</p>
          <p className="text-xl font-bold text-orange-300 mt-1">{formatBRL(resumo.hoje)}</p>
          <p className="text-xs text-zinc-500">{resumo.qtdHoje} parcela(s)</p>
        </div>
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 px-4 py-3">
          <p className="text-[11px] font-semibold text-amber-300 uppercase tracking-wider">Esta semana</p>
          <p className="text-xl font-bold text-amber-300 mt-1">{formatBRL(resumo.semana)}</p>
          <p className="text-xs text-zinc-500">{resumo.qtdSemana} parcela(s) nos próximos 7 dias</p>
        </div>
      </div>

      {/* Busca + filtro */}
      <div className="flex flex-col gap-3 mt-5">
        <input
          value={busca}
          onChange={e => setBusca(e.target.value)}
          placeholder="Buscar por cliente ou telefone…"
          className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none focus:border-[#C79A54]"
        />
        <div className="flex gap-2 overflow-x-auto pb-1">
          {([
            ['todos', 'Em aberto'],
            ['atrasado', 'Atrasados'],
            ['hoje', 'Hoje'],
            ['semana', 'Esta semana'],
            ['depois', 'Mais pra frente'],
            ['quitado', 'Quitados'],
          ] as [Filtro, string][]).map(([valor, rotulo]) => (
            <button
              key={valor}
              type="button"
              onClick={() => setFiltro(valor)}
              className={`shrink-0 px-3 py-1.5 rounded-full border text-xs font-medium transition cursor-pointer ${
                filtro === valor
                  ? 'border-[#C79A54] bg-[#C79A54]/15 text-[#E5C07B]'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600'
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-[1fr_430px] gap-5 mt-4 items-start">
        {/* Lista por urgência */}
        <div className="flex flex-col gap-5 min-w-0">
          {visiveis.length === 0 && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 px-5 py-10 text-center">
              <p className="text-sm text-zinc-400">
                {busca
                  ? 'Nenhum crediário encontrado pra essa busca.'
                  : filtro === 'quitado'
                    ? 'Nenhum crediário quitado ainda.'
                    : 'Nenhum crediário em aberto aqui. 🎉'}
              </p>
            </div>
          )}
          {GAVETAS.map(gaveta => {
            const daGaveta = visiveis
              .filter(x => x.urgencia === gaveta.chave)
              .sort((a, b) =>
                (a.proximaParcela?.data_vencimento ?? '9999')
                  .localeCompare(b.proximaParcela?.data_vencimento ?? '9999')
                || b.saldo - a.saldo)
            if (daGaveta.length === 0) return null
            return (
              <section key={gaveta.chave}>
                <h2 className={`text-sm font-bold ${gaveta.cor}`}>
                  {gaveta.titulo}
                  <span className="text-zinc-600 font-medium"> · {daGaveta.length}</span>
                </h2>
                <div className="flex flex-col gap-2 mt-2">
                  {daGaveta.map(x => {
                    const c = x.crediario
                    const ativo = c.id === selecionadoId
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => abrirFicha(c.id)}
                        className={`w-full text-left rounded-2xl border px-4 py-3 transition cursor-pointer ${
                          ativo
                            ? 'border-[#C79A54] bg-[#C79A54]/10'
                            : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-600'
                        }`}
                      >
                        <span className="flex items-center justify-between gap-3">
                          <span className="font-semibold text-white text-sm truncate">
                            {c.cliente_nome}
                          </span>
                          <span className="font-bold text-white text-sm shrink-0">
                            {x.urgencia === 'quitado' ? formatBRL(c.valor_total) : formatBRL(x.saldo)}
                          </span>
                        </span>
                        <span className="flex items-center justify-between gap-3 mt-1 text-xs text-zinc-500">
                          <span>
                            {x.urgencia === 'quitado'
                              ? 'quitado'
                              : x.proximaParcela
                                ? `parcela ${x.proximaParcela.numero}/${c.num_parcelas} · vence ${formatDataBR(x.proximaParcela.data_vencimento)}`
                                : ''}
                          </span>
                          {x.parcelasAtrasadas > 0 && (
                            <span className="text-red-400 font-semibold shrink-0">
                              {formatBRL(x.valorAtrasado)} atrasado há {x.maiorAtrasoDias}d
                            </span>
                          )}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>

        {/* Ficha da dívida */}
        <div ref={fichaRef} className="lg:sticky lg:top-4 scroll-mt-20">
          {!selecionado ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 px-5 py-10 text-center">
              <p className="text-sm text-zinc-500">
                Toque num cliente pra ver a ficha da dívida: peças, parcelas,
                pagamentos, score e limite.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
              <div className="px-5 py-4 border-b border-zinc-800">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-bold text-white truncate">{selecionado.cliente_nome}</h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Crediário de {formatDataBR(selecionado.created_at)}
                      {selecionado.cliente_id && clientePorId.get(selecionado.cliente_id)?.telefone
                        ? ` · ${clientePorId.get(selecionado.cliente_id)!.telefone}`
                        : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[11px] text-zinc-500 uppercase tracking-wider font-semibold">
                      {saldoSelecionado > 0.005 ? 'Falta pagar' : 'Quitado'}
                    </p>
                    <p className={`text-lg font-bold ${saldoSelecionado > 0.005 ? 'text-white' : 'text-emerald-400'}`}>
                      {formatBRL(saldoSelecionado > 0.005 ? saldoSelecionado : selecionado.valor_total)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-zinc-400">
                  <span>Total: <b className="text-zinc-200">{formatBRL(selecionado.valor_total)}</b></span>
                  <span>
                    Entrada: <b className="text-zinc-200">{formatBRL(selecionado.valor_entrada)}</b>
                    {selecionado.forma_entrada ? ` no ${rotuloForma(selecionado.forma_entrada).toLowerCase()}` : ''}
                  </span>
                  <span>{selecionado.num_parcelas}x no crediário</span>
                </div>
                {pecasSelecionado.length > 0 && (
                  <div className="mt-3">
                    <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">Peças levadas</p>
                    {pecasSelecionado.map((p, i) => (
                      <p key={i} className="text-xs text-zinc-400 mt-0.5">
                        • {p.qtd > 1 ? `${p.qtd}x ` : ''}{p.nome}{p.tamanho ? ` · tam. ${p.tamanho}` : ''}
                      </p>
                    ))}
                  </div>
                )}
              </div>

              {scoreSelecionado && (
                <div className="px-5 py-4 border-b border-zinc-800">
                  <ScorePagadorBloco
                    score={scoreSelecionado.score}
                    limite={scoreSelecionado.limite}
                  />
                </div>
              )}

              {/* Parcelas */}
              <div className="px-5 py-4">
                <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">
                  Parcelas
                </p>
                <div className="flex flex-col gap-2">
                  {parcelasOrdenadas.map(p => {
                    const saldoP = saldoParcela(p)
                    const paga = saldoP <= 0.005
                    const atrasada = !paga && p.data_vencimento < hoje
                    const venceHoje = !paga && p.data_vencimento === hoje
                    const recebendoEsta = recebendo?.parcelaId === p.id && !recebendo.quitar
                    return (
                      <div
                        key={p.id}
                        className={`rounded-xl border px-3.5 py-2.5 ${
                          paga
                            ? 'border-zinc-800/70 bg-zinc-950/40 opacity-70'
                            : atrasada
                              ? 'border-red-500/30 bg-red-500/5'
                              : venceHoje
                                ? 'border-orange-500/30 bg-orange-500/5'
                                : 'border-zinc-800 bg-zinc-950/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-sm text-zinc-300">
                            <b className="text-white">{p.numero}/{selecionado.num_parcelas}</b>
                            {' · '}{formatBRL(p.valor)}
                            {pagoParcela(p) > 0.005 && !paga && (
                              <span className="text-zinc-500"> · já pagou {formatBRL(pagoParcela(p))}, falta {formatBRL(saldoP)}</span>
                            )}
                          </p>
                          {paga ? (
                            <span className="text-xs font-semibold text-emerald-400 shrink-0">
                              ✅ paga{p.data_pagamento ? ` em ${formatDataBR(p.data_pagamento)}` : ''}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setRecebendo(recebendoEsta ? null : { parcelaId: p.id, quitar: false })}
                              className="shrink-0 text-xs font-semibold text-zinc-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg px-3 py-1.5 transition cursor-pointer"
                            >
                              Receber
                            </button>
                          )}
                        </div>
                        <p className={`text-xs mt-0.5 ${atrasada ? 'text-red-400 font-semibold' : 'text-zinc-500'}`}>
                          {paga
                            ? `vencia ${formatDataBR(p.data_vencimento)}`
                            : atrasada
                              ? `venceu ${formatDataBR(p.data_vencimento)} — atrasada`
                              : venceHoje
                                ? 'vence hoje'
                                : `vence ${formatDataBR(p.data_vencimento)}`}
                        </p>
                        {recebendoEsta && (
                          <div className="mt-3 pt-3 border-t border-zinc-800">
                            <ReceberParcelaForm
                              saldoParcela={saldoP}
                              saldoCrediario={saldoSelecionado}
                              onConfirm={handleReceber}
                              onCancel={() => setRecebendo(null)}
                            />
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

                {saldoSelecionado > 0.005 && primeiraAberta && (
                  <div className="mt-4">
                    {recebendo?.quitar ? (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-3">
                        <p className="text-sm font-semibold text-white mb-3">
                          Quitar tudo: {formatBRL(saldoSelecionado)}
                        </p>
                        <ReceberParcelaForm
                          saldoParcela={saldoSelecionado}
                          saldoCrediario={saldoSelecionado}
                          onConfirm={handleReceber}
                          onCancel={() => setRecebendo(null)}
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRecebendo({ parcelaId: primeiraAberta.id, quitar: true })}
                        className="w-full text-sm font-semibold text-emerald-300 border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 rounded-xl px-4 py-2.5 transition cursor-pointer"
                      >
                        Quitar tudo ({formatBRL(saldoSelecionado)})
                      </button>
                    )}
                  </div>
                )}
              </div>

              <HistoricoPagamentos
                pagamentos={pagamentosSelecionado}
                onEstornar={handleEstornar}
              />

              {/* Recibo pra WhatsApp */}
              <div className="px-5 py-4 border-t border-zinc-800">
                {recibo ? (
                  <div>
                    <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">
                      Recibo pronto
                    </p>
                    <pre className="whitespace-pre-wrap text-sm text-zinc-200 bg-zinc-950/60 border border-zinc-800 rounded-xl px-4 py-3 font-sans">
                      {recibo}
                    </pre>
                    <div className="flex gap-2 mt-3">
                      {telefoneSelecionado && (
                        <a
                          href={`https://wa.me/${telefoneSelecionado}?text=${encodeURIComponent(recibo)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="flex-1 text-center text-sm font-semibold text-zinc-900 bg-emerald-400 hover:bg-emerald-300 rounded-xl px-4 py-2.5 transition"
                        >
                          Enviar no WhatsApp
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(recibo)
                            showToast('Recibo copiado.')
                          } catch {
                            showToast('Não consegui copiar — segure o texto pra copiar.', true)
                          }
                        }}
                        className="flex-1 text-sm font-semibold text-zinc-200 border border-zinc-700 bg-zinc-800 hover:border-zinc-500 rounded-xl px-4 py-2.5 transition cursor-pointer"
                      >
                        Copiar recibo
                      </button>
                    </div>
                    {!telefoneSelecionado && (
                      <p className="text-xs text-zinc-600 mt-2">
                        Cliente sem telefone válido no cadastro — copie o recibo e mande manualmente.
                      </p>
                    )}
                  </div>
                ) : pagamentosSelecionado.some(p => !p.estornado_em) ? (
                  <button
                    type="button"
                    onClick={reciboUltimoPagamento}
                    className="w-full text-sm font-medium text-zinc-300 border border-zinc-800 bg-zinc-950/40 hover:border-zinc-600 rounded-xl px-4 py-2.5 transition cursor-pointer"
                  >
                    🧾 Recibo do último pagamento
                  </button>
                ) : (
                  <p className="text-xs text-zinc-600 text-center">
                    Depois de receber, o recibo sai pronto aqui pra mandar no WhatsApp.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {toast && (
        <div className={`fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-sm font-medium shadow-lg max-w-[92vw] text-center ${
          toast.erro ? 'bg-red-500 text-white' : 'bg-emerald-500 text-zinc-900'
        }`}>
          {toast.texto}
        </div>
      )}
    </div>
  )
}
