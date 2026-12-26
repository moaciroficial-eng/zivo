'use client'

import { useCallback, useEffect, useState } from 'react'

/* Equipe da loja: cada funcionário com login próprio e papel.
   Substitui o PIN compartilhado do balcão (que continua existindo
   como transição no login do dono). */

type Membro = {
  id: string; email: string | null; role: string; status: string; rotulo: string
}

const PAPEIS = [
  { valor: 'member', rotulo: 'Funcionário', desc: 'Atende no WhatsApp e registra venda. Não vê faturamento nem custo.' },
  { valor: 'manager', rotulo: 'Gerente', desc: 'Tudo do funcionário + preços, campanhas e valores.' },
  { valor: 'admin', rotulo: 'Administrador', desc: 'Tudo do gerente + configurações, credenciais, equipe e assinatura.' },
]

export default function EquipePage() {
  const [membros, setMembros] = useState<Membro[]>([])
  const [limite, setLimite] = useState<number | null>(null)
  const [aguardando, setAguardando] = useState(false)
  const [email, setEmail] = useState('')
  const [papel, setPapel] = useState('member')
  const [link, setLink] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)

  const aplicar = useCallback((r: { ok?: boolean; membros?: Membro[]; limite?: number | null; aguardandoMigration?: boolean; erro?: string } | null) => {
    if (r?.ok) {
      setMembros(r.membros ?? [])
      setLimite(r.limite ?? null)
      setAguardando(!!r.aguardandoMigration)
    } else {
      setMsg(r?.erro ?? 'Não consegui carregar a equipe.')
    }
  }, [])

  const carregar = useCallback(async () => {
    aplicar(await fetch('/api/equipe').then(x => x.json()).catch(() => null))
  }, [aplicar])

  useEffect(() => {
    fetch('/api/equipe').then(x => x.json()).then(aplicar).catch(() => {})
  }, [aplicar])

  async function convidar() {
    setCarregando(true); setMsg(null); setLink(null)
    const r = await fetch('/api/equipe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, role: papel }),
    }).then(x => x.json()).catch(() => ({ ok: false, erro: 'Erro de conexão.' }))
    setCarregando(false)
    if (r.ok) {
      setLink(r.link)
      setEmail('')
      carregar()
    } else {
      setMsg(r.erro ?? 'Não consegui convidar.')
    }
  }

  async function remover(id: string) {
    const r = await fetch(`/api/equipe/${id}`, { method: 'DELETE' }).then(x => x.json()).catch(() => ({ ok: false }))
    if (r.ok) carregar()
    else setMsg(r.erro ?? 'Não consegui remover.')
  }

  async function trocarPapel(id: string, role: string) {
    const r = await fetch(`/api/equipe/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    }).then(x => x.json()).catch(() => ({ ok: false }))
    if (r.ok) carregar()
    else setMsg(r.erro ?? 'Não consegui trocar o papel.')
  }

  const INPUT = 'bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none focus:border-[#C79A54] w-full'

  return (
    <div className="min-h-screen bg-[#09090b] text-white px-4 sm:px-6 py-8">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Equipe</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Cada pessoa com login próprio e permissão certa — sem compartilhar sua senha nem PIN.
            {limite ? ` Seu plano permite ${limite} pessoas com login.` : ''}
          </p>
        </div>

        {aguardando && (
          <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">
            O multi-usuário está aguardando ativação no sistema. Assim que ativar, os convites liberam aqui.
          </p>
        )}
        {msg && (
          <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">{msg}</p>
        )}

        <div className="bg-zinc-900/50 border border-zinc-800/60 rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-300">Quem tem acesso</h2>
          {membros.map(m => (
            <div key={m.id} className="flex flex-wrap items-center gap-2 py-2 border-b border-zinc-800/60 last:border-0">
              <div className="flex-1 min-w-[180px]">
                <p className="text-sm font-medium">{m.email ?? '—'}</p>
                <p className="text-xs text-zinc-500">{m.status === 'convite' ? 'Convite pendente' : 'Ativo'}</p>
              </div>
              {m.role === 'owner' ? (
                <span className="text-xs font-bold text-[#F0CC88] bg-[#C79A54]/10 border border-[#C79A54]/30 rounded-full px-2.5 py-1">Dono</span>
              ) : (
                <>
                  <select
                    value={m.role}
                    onChange={e => trocarPapel(m.id, e.target.value)}
                    className="bg-zinc-800 border border-zinc-700 rounded-lg px-2 py-1.5 text-sm"
                    aria-label="Papel do membro"
                  >
                    {PAPEIS.map(p => <option key={p.valor} value={p.valor}>{p.rotulo}</option>)}
                  </select>
                  <button onClick={() => remover(m.id)} className="text-sm text-red-300 border border-zinc-700 hover:border-red-500/50 rounded-lg px-3 py-1.5 cursor-pointer">
                    Remover
                  </button>
                </>
              )}
            </div>
          ))}
          {membros.length === 0 && <p className="text-sm text-zinc-500">Carregando…</p>}
        </div>

        <div className="bg-zinc-900/50 border border-zinc-800/60 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-zinc-300">Convidar funcionário</h2>
          <input
            type="email" value={email} onChange={e => setEmail(e.target.value)}
            placeholder="E-mail do funcionário" className={INPUT} autoComplete="off"
          />
          <div className="space-y-2">
            {PAPEIS.map(p => (
              <label key={p.valor} className="flex gap-3 items-start bg-zinc-800/50 border border-zinc-800 rounded-xl px-4 py-3 cursor-pointer">
                <input type="radio" name="papel" checked={papel === p.valor} onChange={() => setPapel(p.valor)} className="mt-1" />
                <span>
                  <span className="block text-sm font-medium">{p.rotulo}</span>
                  <span className="block text-xs text-zinc-500">{p.desc}</span>
                </span>
              </label>
            ))}
          </div>
          <button
            onClick={convidar} disabled={carregando || !email.trim()}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-[#C79A54] to-[#A67C3D] text-[#16151A] font-semibold text-sm disabled:opacity-50 cursor-pointer"
          >
            {carregando ? 'Gerando convite…' : 'Gerar link de convite'}
          </button>
          {link && (
            <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-4 py-3 space-y-2">
              <p className="text-sm text-emerald-200">Manda esse link pra pessoa (vale 7 dias, só pro e-mail convidado):</p>
              <p className="text-xs break-all text-emerald-100">{link}</p>
              <button
                onClick={() => navigator.clipboard?.writeText(link)}
                className="text-sm font-semibold border border-emerald-500/40 rounded-lg px-3 py-1.5 cursor-pointer"
              >
                Copiar link
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
