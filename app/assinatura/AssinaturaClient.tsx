'use client'

import { useState } from 'react'
import { PLANOS, type PlanoId, type StatusResumo, type LimitesPlano } from '@/lib/assinatura'

export default function AssinaturaClient({
  planoAtual, status, resumo, isento, podeGerenciar, limites, uso,
}: {
  planoAtual: PlanoId | null
  status: string
  resumo: StatusResumo
  isento: boolean
  podeGerenciar: boolean
  limites: LimitesPlano | null
  uso: { iaMes: number; membros: number; produtos: number; clientes: number }
}) {
  const [carregando, setCarregando] = useState<PlanoId | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  async function assinar(plano: PlanoId) {
    setCarregando(plano); setMsg(null)
    try {
      const res = await fetch('/api/assinatura/criar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plano }),
      })
      const d = await res.json()
      if (d.ok && d.url) { window.location.href = d.url; return }
      setMsg(d.erro ?? 'Não consegui iniciar a assinatura.')
    } catch {
      setMsg('Erro de conexão. Tente de novo.')
    } finally {
      setCarregando(null)
    }
  }

  const [cancelando, setCancelando] = useState(false)

  async function cancelar() {
    if (!window.confirm('Cancelar a assinatura? Você usa até o fim do período já pago e depois o acesso pausa.')) return
    setCancelando(true); setMsg(null)
    const r = await fetch('/api/assinatura/cancelar', { method: 'POST' })
      .then(x => x.json()).catch(() => ({ ok: false, erro: 'Erro de conexão.' }))
    setCancelando(false)
    setMsg(r.ok ? r.mensagem : (r.erro ?? 'Não consegui cancelar.'))
    if (r.ok) window.location.reload()
  }

  const corStatus = resumo.ativo ? 'text-[#00D4AA] border-[#00D4AA]/30 bg-[#00D4AA]/10'
    : 'text-amber-300 border-amber-500/30 bg-amber-500/10'

  return (
    <main className="min-h-screen bg-[#09090b] text-white px-4 sm:px-6 py-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-2xl font-bold">Assinatura</h1>
        <p className="text-sm text-zinc-400 mt-1">Escolha o plano do Terny pra sua loja.</p>

        <div className={`mt-4 inline-flex items-center gap-2 text-sm font-medium rounded-full px-3.5 py-1.5 border ${corStatus}`}>
          <span className="w-1.5 h-1.5 rounded-full bg-current" /> {resumo.rotulo}
        </div>

        <div className="grid sm:grid-cols-2 gap-4 mt-6">
          {(Object.keys(PLANOS) as PlanoId[]).map(id => {
            const p = PLANOS[id]
            const atual = planoAtual === id && status === 'ativa'
            const destaque = id === 'pro'
            return (
              <div key={id} className={`rounded-2xl border p-6 flex flex-col ${destaque ? 'border-[#C79A54]/40 bg-gradient-to-b from-[#C79A54]/10 to-transparent' : 'border-zinc-800 bg-zinc-900/50'}`}>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold">{p.nome}</h2>
                  {atual && <span className="text-[11px] font-bold text-[#00D4AA] bg-[#00D4AA]/15 rounded-full px-2 py-0.5">Seu plano</span>}
                </div>
                <div className="flex items-end gap-1 mt-2 mb-3">
                  <span className="text-sm text-zinc-500 mb-1">R$</span>
                  <span className="text-4xl font-extrabold tracking-tight">{p.preco}</span>
                  <span className="text-sm text-zinc-500 mb-1">/mês</span>
                </div>
                <p className="text-sm text-zinc-400">{p.descricao}</p>
                <ul className="text-xs text-zinc-500 mt-3 mb-5 space-y-1 flex-1">
                  <li>Até {p.limites.membros} pessoas com login</li>
                  <li>Até {p.limites.produtos.toLocaleString('pt-BR')} produtos e {p.limites.clientes.toLocaleString('pt-BR')} clientes</li>
                  <li>{p.limites.iaMes.toLocaleString('pt-BR')} usos de IA do painel/mês</li>
                </ul>
                <button
                  onClick={() => assinar(id)}
                  disabled={carregando !== null || atual}
                  className={`mt-5 w-full rounded-xl py-3 text-sm font-semibold transition disabled:opacity-50 ${destaque ? 'bg-[#C79A54] hover:bg-[#B98C46] text-[#16151A]' : 'bg-white/10 hover:bg-white/15 text-white'}`}
                >
                  {atual ? 'Plano atual' : carregando === id ? 'Abrindo…' : `Assinar ${p.nome}`}
                </button>
              </div>
            )
          })}
        </div>

        {msg && (
          <p className="mt-5 text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">{msg}</p>
        )}

        {resumo.bloqueado && (
          <p className="mt-5 text-sm text-red-200 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
            Acesso pausado: {resumo.rotulo}. Assine um plano pra voltar a usar o Terny — seus dados estão guardados.
          </p>
        )}
        {resumo.emCarencia && (
          <p className="mt-5 text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">
            {resumo.rotulo}. Depois da carência o acesso pausa até regularizar.
          </p>
        )}

        {limites && (
          <div className="mt-6 bg-zinc-900/50 border border-zinc-800/60 rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-zinc-300 mb-3">Uso da loja</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              {[
                ['Equipe', uso.membros, limites.membros],
                ['Produtos', uso.produtos, limites.produtos],
                ['Clientes', uso.clientes, limites.clientes],
                ['IA no mês', uso.iaMes, limites.iaMes],
              ].map(([rotulo, atual, max]) => (
                <div key={rotulo as string}>
                  <p className="text-lg font-bold">{atual}<span className="text-zinc-500 text-sm">/{max}</span></p>
                  <p className="text-xs text-zinc-500">{rotulo}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {!isento && podeGerenciar && status !== 'cancelada' && status !== 'trial' && (
          <button
            onClick={cancelar} disabled={cancelando}
            className="mt-6 text-sm text-zinc-400 underline hover:text-red-300 disabled:opacity-50 cursor-pointer"
          >
            {cancelando ? 'Cancelando…' : 'Cancelar assinatura'}
          </button>
        )}

        <p className="text-xs text-zinc-600 mt-6">Pagamento mensal, cancele quando quiser. O custo das mensagens do WhatsApp (Meta) pode ser à parte dependendo do plano.</p>
      </div>
    </main>
  )
}
