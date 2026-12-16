'use client'

import { useEffect, useState } from 'react'
import { IMPLANTACAO_PRECO, PLANOS, type PlanoId, type StatusResumo } from '@/lib/assinatura'

export default function AssinaturaClient({
  planoAtual, status, resumo, cobrancaAtiva, voltouDoCheckout, veioBloqueado,
}: {
  planoAtual: PlanoId | null
  status: string
  resumo: StatusResumo
  cobrancaAtiva: boolean
  voltouDoCheckout: boolean
  veioBloqueado: boolean
}) {
  const [carregando, setCarregando] = useState<PlanoId | 'cancelar' | null>(null)
  const [msg, setMsg] = useState<string | null>(
    voltouDoCheckout ? 'Voltou do pagamento — confirmando com o Mercado Pago…' : null,
  )
  const pendente = !!resumo.planoPendente && status !== 'ativa'

  /* Voltou do checkout ou há pagamento pendente: confere no servidor
     (que reconcilia com o MP) algumas vezes, sem o lojista apertar nada. */
  useEffect(() => {
    if (!voltouDoCheckout && !pendente) return
    let cancelado = false
    let tentativas = 0
    const conferir = async () => {
      tentativas += 1
      try {
        const res = await fetch('/api/assinatura/status', { cache: 'no-store' })
        const d = await res.json()
        if (cancelado) return
        if (d.ok && d.status === 'ativa') { window.location.href = '/assinatura'; return }
        if (tentativas >= 5) {
          setMsg('Pagamento ainda não confirmado. Se você já pagou, aguarde alguns minutos e recarregue esta página — nada é cobrado duas vezes.')
          return
        }
      } catch { /* tenta de novo */ }
      if (!cancelado) setTimeout(conferir, 3000)
    }
    const t = setTimeout(conferir, 1500)
    return () => { cancelado = true; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function assinar(plano: PlanoId) {
    setCarregando(plano); setMsg(null)
    try {
      const res = await fetch('/api/assinatura/criar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plano }),
      })
      const d = await res.json()
      if (d.ok && d.url) { window.location.href = d.url; return }
      if (d.ok && d.atualizado) { setMsg(d.mensagem); setTimeout(() => window.location.reload(), 1600); return }
      setMsg(d.erro ?? 'Não consegui iniciar a assinatura.')
    } catch {
      setMsg('Erro de conexão. Tente de novo.')
    } finally {
      setCarregando(null)
    }
  }

  async function cancelar() {
    const ok = window.confirm(
      'Cancelar a assinatura?\n\nVocê continua usando até o fim do período já pago e seus dados ficam guardados. Dá pra assinar de novo quando quiser.',
    )
    if (!ok) return
    setCarregando('cancelar'); setMsg(null)
    try {
      const res = await fetch('/api/assinatura/cancelar', { method: 'POST' })
      const d = await res.json()
      setMsg(d.mensagem ?? d.erro ?? 'Não consegui cancelar agora.')
      if (d.ok) setTimeout(() => window.location.reload(), 1800)
    } catch {
      setMsg('Erro de conexão. Tente de novo.')
    } finally {
      setCarregando(null)
    }
  }

  const corStatus = resumo.ativo ? 'text-[#00D4AA] border-[#00D4AA]/30 bg-[#00D4AA]/10'
    : 'text-amber-300 border-amber-500/30 bg-amber-500/10'
  const podeCancelar = status === 'ativa' || status === 'inadimplente' || (status === 'trial' && pendente)

  return (
    <main className="min-h-screen bg-[#09090b] text-white px-4 sm:px-6 py-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-2xl font-bold">Assinatura</h1>
        <p className="text-sm text-zinc-400 mt-1">Escolha o plano do Terny pra sua loja.</p>

        <div className={`mt-4 inline-flex items-center gap-2 text-sm font-medium rounded-full px-3.5 py-1.5 border ${corStatus}`}>
          <span className="w-1.5 h-1.5 rounded-full bg-current" /> {resumo.rotulo}
        </div>

        {veioBloqueado && !resumo.ativo && (
          <p className="mt-4 text-sm text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-xl px-4 py-3">
            O acesso ao painel está pausado porque a assinatura não está ativa. Seus dados estão
            guardados e voltam assim que você assinar ou regularizar o pagamento aqui embaixo.
          </p>
        )}
        {pendente && (
          <p className="mt-4 text-sm text-zinc-300 bg-white/5 border border-white/10 rounded-xl px-4 py-3">
            Pagamento do plano {PLANOS[resumo.planoPendente!].nome} aguardando confirmação do
            Mercado Pago. Se você fechou o checkout sem pagar, é só assinar de novo — nada foi cobrado.
          </p>
        )}
        {!cobrancaAtiva && (
          <p className="mt-4 text-sm text-zinc-300 bg-white/5 border border-white/10 rounded-xl px-4 py-3">
            A cobrança ainda está sendo finalizada. Você pode usar o Terny no teste grátis e
            assinar assim que ela abrir — nenhum valor é cobrado agora.
          </p>
        )}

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
                  {destaque && !atual && <span className="text-[11px] font-bold text-[#F0CC88] bg-[#C79A54]/25 rounded-full px-2 py-0.5">Principal</span>}
                </div>
                <div className="flex items-end gap-1 mt-2 mb-3">
                  <span className="text-sm text-zinc-500 mb-1">R$</span>
                  <span className="text-4xl font-extrabold tracking-tight">{p.preco}</span>
                  <span className="text-sm text-zinc-500 mb-1">/mês</span>
                </div>
                <p className="text-sm text-zinc-400">{p.descricao}</p>
                <ul className="mt-3 flex flex-col gap-1.5 flex-1">
                  {p.itens.map(item => (
                    <li key={item} className="text-sm text-zinc-300 flex gap-2">
                      <span className="text-[#00D4AA] shrink-0">✓</span>{item}
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => assinar(id)}
                  disabled={carregando !== null || atual}
                  className={`mt-5 w-full rounded-xl py-3 text-sm font-semibold transition disabled:opacity-50 ${destaque ? 'bg-[#C79A54] hover:bg-[#B98C46] text-[#16151A]' : 'bg-white/10 hover:bg-white/15 text-white'}`}
                >
                  {atual ? 'Plano atual'
                    : carregando === id ? 'Abrindo…'
                    : status === 'ativa' ? `Trocar pro ${p.nome}`
                    : resumo.emTrial ? `Assinar ${p.nome} (cobra só após o teste)`
                    : `Assinar ${p.nome}`}
                </button>
              </div>
            )
          })}
        </div>

        {msg && (
          <p className="mt-5 text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">{msg}</p>
        )}

        {podeCancelar && (
          <button
            onClick={cancelar}
            disabled={carregando !== null}
            className="mt-6 text-sm text-zinc-400 underline underline-offset-4 hover:text-zinc-200 disabled:opacity-50"
          >
            {carregando === 'cancelar' ? 'Cancelando…' : 'Cancelar assinatura'}
          </button>
        )}

        <p className="text-xs text-zinc-600 mt-6">
          Pagamento mensal no cartão pelo Mercado Pago, cancele quando quiser aqui mesmo — o acesso
          continua até o fim do período já pago. Implantação assistida de R$ {IMPLANTACAO_PRECO} (única),
          isenta pros primeiros pilotos. Mensagens de campanha acima da franquia do plano são cobradas
          à parte, sempre com aviso antes.
        </p>
      </div>
    </main>
  )
}
