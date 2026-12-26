'use client'

import { use, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

/* Aceitar convite de equipe: a pessoa entra/cria conta com o e-mail
   convidado e confirma aqui. O token só é conferido no servidor. */
export default function ConvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const router = useRouter()
  const [msg, setMsg] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)

  async function aceitar() {
    setCarregando(true); setMsg(null)
    const r = await fetch('/api/convite/aceitar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    }).then(x => x.json()).catch(() => ({ ok: false, erro: 'Erro de conexão.' }))
    setCarregando(false)
    if (r.ok) router.push('/dashboard')
    else setMsg(r.erro ?? 'Não consegui aceitar o convite.')
  }

  return (
    <main className="min-h-screen bg-[#09090b] text-white flex items-center justify-center px-4">
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl p-8 space-y-5">
        <div>
          <h1 className="text-xl font-bold">Convite pra equipe</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Você foi convidado pra trabalhar numa loja no Terny. Entre (ou crie sua conta)
            com o <b>mesmo e-mail que recebeu o convite</b> e depois confirme aqui.
          </p>
        </div>
        {msg && (
          <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">{msg}</p>
        )}
        <button
          onClick={aceitar} disabled={carregando}
          className="w-full py-3 rounded-xl bg-gradient-to-r from-[#C79A54] to-[#A67C3D] text-[#16151A] font-semibold text-sm disabled:opacity-50 cursor-pointer"
        >
          {carregando ? 'Confirmando…' : 'Aceitar convite e entrar'}
        </button>
        <p className="text-sm text-zinc-500 text-center">
          Ainda não tem conta? <Link href="/signup" className="text-[#F0CC88] underline">Criar conta</Link>
          {' · '}Já tem? <Link href="/login" className="text-[#F0CC88] underline">Entrar</Link>
          <span className="block text-xs mt-2">Depois de entrar, volte neste link pra confirmar.</span>
        </p>
      </div>
    </main>
  )
}
