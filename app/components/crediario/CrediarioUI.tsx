'use client'

/* Peças compartilhadas do crediário (Vendas e Clientes usam as mesmas):
   receber parcela com valor parcial + data do pagamento editável, e o
   bloco de score/limite do cliente. A gravação é transacional no banco
   (receber_crediario) — aqui é só a tela. */

import { useState } from 'react'
import {
  FORMAS_RECEBIMENTO, hojeLoja, rotuloForma,
  type AlertaCrediario, type LimiteCrediario, type ScorePagador,
} from '@/lib/crediario'

export const formatBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

export const formatDataBR = (d: string) => {
  const [y, m, dia] = d.slice(0, 10).split('-')
  return `${dia}/${m}/${y}`
}

export type PagamentoLivro = {
  id: string
  crediario_id: string
  parcela_id: string | null
  grupo_id: string
  valor: number
  forma_pagamento: string
  data_pagamento: string
  registrado_em: string
  recebido_por: string | null
  observacao: string | null
  estornado_em: string | null
  estorno_motivo: string | null
}

/* Receber parcela: valor editável (parcial distribui pras próximas),
   data em que o cliente pagou de verdade (pagou dia 3, lança dia 5
   com a data certa) e forma — confirma num botão só, sem clique
   acidental na forma já gravando. */
export function ReceberParcelaForm({ saldoParcela, saldoCrediario, onConfirm, onCancel }: {
  saldoParcela: number
  saldoCrediario: number
  onConfirm: (dados: { valor: number; forma: string; dataPagamento: string }) => Promise<void>
  onCancel: () => void
}) {
  const hoje = hojeLoja()
  const [valor, setValor] = useState(String(saldoParcela).replace('.', ','))
  const [data, setData] = useState(hoje)
  const [forma, setForma] = useState<string>('pix')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  const valorNum = parseFloat(
    valor.includes(',') ? valor.replace(/\./g, '').replace(',', '.') : valor,
  ) || 0

  async function confirmar() {
    if (valorNum <= 0) { setErro('Informe o valor recebido.'); return }
    if (valorNum > saldoCrediario + 0.005) {
      setErro(`Valor maior que o saldo do crediário (${formatBRL(saldoCrediario)}).`)
      return
    }
    if (!data || data > hoje) { setErro('Data do pagamento não pode ser no futuro.'); return }
    setErro('')
    setSalvando(true)
    try {
      await onConfirm({ valor: valorNum, forma, dataPagamento: data })
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs text-zinc-500 block mb-1">Valor recebido</label>
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-zinc-500">R$</span>
            <input
              value={valor}
              onChange={e => setValor(e.target.value)}
              inputMode="decimal"
              autoFocus
              className="w-32 bg-zinc-800 border border-zinc-700 rounded-lg pl-8 pr-2 py-2 text-sm text-white outline-none focus:border-emerald-500 [color-scheme:dark]"
            />
          </div>
        </div>
        <div>
          <label className="text-xs text-zinc-500 block mb-1">Data em que o cliente pagou</label>
          <input
            type="date"
            value={data}
            max={hoje}
            onChange={e => setData(e.target.value)}
            className="bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-emerald-500 [color-scheme:dark]"
          />
        </div>
        <p className="text-[11px] text-zinc-600 pb-2">
          falta nesta parcela: {formatBRL(saldoParcela)}
          {valorNum > saldoParcela + 0.005 && ' · o que sobrar abate as próximas'}
          {valorNum > 0 && valorNum < saldoParcela - 0.005 && ' · pagamento parcial, o resto continua em aberto'}
        </p>
      </div>
      <div>
        <p className="text-xs text-zinc-500 mb-1.5">Como o cliente pagou?</p>
        <div className="grid grid-cols-4 gap-2">
          {FORMAS_RECEBIMENTO.map(m => (
            <button
              key={m.value}
              type="button"
              onClick={() => setForma(m.value)}
              className={`py-2 rounded-lg border text-xs font-medium transition cursor-pointer ${
                forma === m.value
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-zinc-500'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {erro && <p className="text-xs text-red-400">{erro}</p>}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={confirmar}
          disabled={salvando}
          className="text-sm font-semibold text-zinc-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg px-4 py-2 transition cursor-pointer disabled:opacity-50"
        >
          {salvando ? 'Registrando…' : `Confirmar recebimento${valorNum > 0 ? ` de ${formatBRL(valorNum)}` : ''}`}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={salvando}
          className="text-sm text-zinc-500 hover:text-zinc-300 transition cursor-pointer disabled:opacity-50"
        >
          Cancelar
        </button>
      </div>
    </div>
  )
}

/* Histórico do livro de pagamentos de um crediário, agrupado por
   recebimento, com estorno (nada é apagado: o estorno fica registrado). */
export function HistoricoPagamentos({ pagamentos, onEstornar }: {
  pagamentos: PagamentoLivro[]
  onEstornar?: (grupoId: string) => Promise<void>
}) {
  const [confirmando, setConfirmando] = useState<string | null>(null)
  const [estornando, setEstornando] = useState<string | null>(null)
  if (pagamentos.length === 0) return null

  const grupos = new Map<string, PagamentoLivro[]>()
  for (const p of pagamentos) {
    const lista = grupos.get(p.grupo_id) ?? []
    lista.push(p)
    grupos.set(p.grupo_id, lista)
  }
  const ordenados = [...grupos.values()].sort(
    (a, b) => b[0].data_pagamento.localeCompare(a[0].data_pagamento)
      || b[0].registrado_em.localeCompare(a[0].registrado_em),
  )

  return (
    <div className="px-5 py-3 bg-zinc-950/40">
      <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">
        Pagamentos recebidos
      </p>
      <div className="flex flex-col gap-1.5">
        {ordenados.map(grupo => {
          const p = grupo[0]
          const total = grupo.reduce((s, x) => s + Number(x.valor), 0)
          const estornado = !!p.estornado_em
          const lancadoOutroDia = p.registrado_em.slice(0, 10) > p.data_pagamento
          return (
            <div key={p.grupo_id} className={`flex items-center justify-between gap-3 text-xs ${estornado ? 'opacity-50' : ''}`}>
              <p className="text-zinc-400 min-w-0">
                <span className={`font-semibold ${estornado ? 'line-through text-zinc-500' : 'text-emerald-400'}`}>
                  {formatBRL(total)}
                </span>
                {' '}· {rotuloForma(p.forma_pagamento)} · pago em {formatDataBR(p.data_pagamento)}
                {lancadoOutroDia && <span className="text-zinc-600"> (lançado em {formatDataBR(p.registrado_em.slice(0, 10))})</span>}
                {p.recebido_por && <span className="text-zinc-600"> · recebido por {p.recebido_por}</span>}
                {estornado && <span className="text-red-400"> · estornado{p.estorno_motivo ? `: ${p.estorno_motivo}` : ''}</span>}
              </p>
              {onEstornar && !estornado && (
                confirmando === p.grupo_id ? (
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="text-zinc-400">Estornar?</span>
                    <button
                      type="button"
                      disabled={estornando === p.grupo_id}
                      onClick={async () => {
                        setEstornando(p.grupo_id)
                        try { await onEstornar(p.grupo_id) } finally {
                          setEstornando(null); setConfirmando(null)
                        }
                      }}
                      className="text-red-400 font-semibold hover:text-red-300 cursor-pointer disabled:opacity-50"
                    >
                      Sim
                    </button>
                    <button type="button" onClick={() => setConfirmando(null)}
                      className="text-zinc-500 hover:text-zinc-300 cursor-pointer">Não</button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmando(p.grupo_id)}
                    className="text-zinc-600 hover:text-red-400 transition cursor-pointer shrink-0"
                  >
                    Estornar
                  </button>
                )
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

const COR_SCORE: Record<ScorePagador['classificacao'], string> = {
  otimo: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
  bom: 'text-emerald-300 border-emerald-500/20 bg-emerald-500/5',
  regular: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
  ruim: 'text-red-400 border-red-500/30 bg-red-500/10',
  sem_historico: 'text-zinc-400 border-zinc-700 bg-zinc-800/60',
}

/* Score interno de bom pagador + limite sugerido, com os motivos. */
export function ScorePagadorBloco({ score, limite, alertas, compacto }: {
  score: ScorePagador
  limite: LimiteCrediario
  alertas?: AlertaCrediario[]
  compacto?: boolean
}) {
  return (
    <div className={`rounded-2xl border px-4 py-3 ${COR_SCORE[score.classificacao]}`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm font-semibold text-white">
          {score.score != null ? `Score ${score.score}/100 · ${score.rotulo}` : score.rotulo}
        </p>
        <p className="text-xs text-zinc-400">
          Limite {limite.origem === 'manual' ? 'definido' : 'sugerido'}:{' '}
          <span className="font-bold text-white">{formatBRL(limite.limiteSugerido)}</span>
          {score.saldoAberto > 0 && (
            <> · em aberto {formatBRL(score.saldoAberto)} · cabe mais {formatBRL(limite.disponivel)}</>
          )}
        </p>
      </div>
      {!compacto && (
        <>
          <p className="text-xs text-zinc-400 mt-1.5">{limite.explicacao}</p>
          {score.motivos.map(m => (
            <p key={m} className="text-xs text-zinc-500 mt-0.5">• {m}</p>
          ))}
        </>
      )}
      {(alertas ?? []).map(a => (
        <p key={a.texto} className={`text-xs font-semibold mt-2 ${a.nivel === 'perigo' ? 'text-red-400' : 'text-amber-300'}`}>
          ⚠️ {a.texto}
        </p>
      ))}
    </div>
  )
}

/* Erro de função/tabela ainda não ativada no banco (preview antes da
   migration): avisa honesto e não grava pelo caminho antigo. */
export function erroMigrationPendente(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false
  const msg = (error.message ?? '').toLowerCase()
  return error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01'
    || msg.includes('could not find the function')
    || msg.includes('does not exist')
    || msg.includes('schema cache')
}

export const MSG_MIGRATION_PENDENTE =
  'Crediário novo aguardando ativação no banco. Nada foi gravado — avise a Muse pra aplicar a migration.'
