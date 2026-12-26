'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'

/* Admin global da plataforma (fundador): lojas, assinaturas,
   métricas e ações auditadas. Separado do admin de cada loja.
   O gate de verdade é no servidor (/api/admin/lojas). */

type LojaAdmin = {
  organizationId: string | null; tenantId: string; nome: string
  statusOrganizacao: string; isento: boolean; processamentoAtivo: boolean
  whatsappConfigurado: boolean; plano: string | null; statusAssinatura: string | null
  trialAte: string | null; proximoVencimento: string | null
}

type LogAdmin = { ator_email: string | null; acao: string; alvo_user_id: string | null; criado_em: string }

function fmtData(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

export default function AdminLojasPage() {
  const [lojas, setLojas] = useState<LojaAdmin[]>([])
  const [metricas, setMetricas] = useState<Record<string, number> | null>(null)
  const [logs, setLogs] = useState<LogAdmin[]>([])
  const [aguardando, setAguardando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const aplicar = useCallback((r: {
    ok?: boolean; lojas?: LojaAdmin[]; metricas?: Record<string, number> | null
    logs?: LogAdmin[]; aguardandoMigration?: boolean; erro?: string
  } | null) => {
    if (r?.ok) {
      setLojas(r.lojas ?? []); setMetricas(r.metricas ?? null)
      setLogs(r.logs ?? []); setAguardando(!!r.aguardandoMigration)
    } else {
      setMsg(r?.erro ?? 'Sem acesso ao admin global.')
    }
  }, [])

  const carregar = useCallback(async () => {
    aplicar(await fetch('/api/admin/lojas').then(x => x.json()).catch(() => null))
  }, [aplicar])

  useEffect(() => {
    fetch('/api/admin/lojas').then(x => x.json()).then(aplicar).catch(() => {})
  }, [aplicar])

  async function agir(acao: string, tenantId: string, extra: Record<string, string> = {}) {
    const r = await fetch('/api/admin/lojas', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acao, tenantId, ...extra }),
    }).then(x => x.json()).catch(() => ({ ok: false }))
    if (r.ok) { setMsg(null); carregar() }
    else setMsg(r.erro ?? 'Ação falhou.')
  }

  return (
    <div className="min-h-screen bg-[#080B10] text-white p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-5">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#C79A54]/30 bg-[#C79A54]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#F0CC88] mb-2">
            Canal do fundador
          </div>
          <h1 className="text-xl font-bold">Admin global — lojas e assinaturas</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Todas as lojas da plataforma. <Link href="/admin/erros" className="underline">Ver erros</Link>
          </p>
        </div>

        {aguardando && (
          <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">
            Organizações aguardando a migration da Fase 4 — listando pelas configurações de loja.
          </p>
        )}
        {msg && (
          <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">{msg}</p>
        )}

        {metricas && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              ['Lojas', metricas.totalLojas], ['Em trial', metricas.trial],
              ['Ativas', metricas.ativas], ['Inadimplentes', metricas.inadimplentes],
              ['Msgs 7d', metricas.mensagens7d], ['Vendas 30d', metricas.vendas30d],
            ].map(([rotulo, valor]) => (
              <div key={rotulo as string} className="bg-zinc-900/50 border border-zinc-800/60 rounded-2xl p-4">
                <p className="text-2xl font-bold">{valor}</p>
                <p className="text-xs text-zinc-500">{rotulo}</p>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2">
          {lojas.map(loja => (
            <div key={loja.tenantId} className="bg-zinc-900/50 border border-zinc-800/60 rounded-xl p-4 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[200px]">
                <p className="text-sm font-semibold">
                  {loja.nome}
                  {loja.isento && <span className="ml-2 text-[11px] font-bold text-[#F0CC88]">FUNDADORA</span>}
                  {loja.statusOrganizacao === 'bloqueada' && <span className="ml-2 text-[11px] font-bold text-red-300">BLOQUEADA</span>}
                </p>
                <p className="text-xs text-zinc-500">
                  Plano: {loja.plano ?? '—'} · Assinatura: {loja.statusAssinatura ?? '—'}
                  {' · '}Trial até {fmtData(loja.trialAte)} · Vence {fmtData(loja.proximoVencimento)}
                  {' · '}WhatsApp {loja.whatsappConfigurado ? 'conectado' : 'não conectado'}
                  {' · '}Automações {loja.processamentoAtivo ? 'ligadas' : 'paradas'}
                </p>
              </div>
              {!loja.isento && (
                loja.statusOrganizacao === 'bloqueada' ? (
                  <button onClick={() => agir('desbloquear', loja.tenantId)} className="text-sm border border-zinc-700 hover:border-emerald-500/50 rounded-lg px-3 py-1.5 cursor-pointer">
                    Desbloquear
                  </button>
                ) : (
                  <button onClick={() => agir('bloquear', loja.tenantId)} className="text-sm border border-zinc-700 hover:border-red-500/50 rounded-lg px-3 py-1.5 cursor-pointer">
                    Bloquear
                  </button>
                )
              )}
            </div>
          ))}
          {lojas.length === 0 && !msg && <p className="text-sm text-zinc-500">Carregando…</p>}
        </div>

        {logs.length > 0 && (
          <div className="bg-zinc-900/50 border border-zinc-800/60 rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-zinc-300 mb-3">Ações administrativas recentes</h2>
            <div className="space-y-1">
              {logs.map((log, i) => (
                <p key={i} className="text-xs text-zinc-400">
                  {new Date(log.criado_em).toLocaleString('pt-BR')} · {log.ator_email ?? '—'} · {log.acao}
                  {log.alvo_user_id ? ` · loja ${log.alvo_user_id.slice(0, 8)}` : ''}
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
