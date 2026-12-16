'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { signup } from '@/app/actions/auth'
import { Wordmark } from '@/app/components/Wordmark'
import { PLANOS_ENTRADA, TRIAL_DIAS, type PlanoEntradaId } from '@/lib/onboarding'

export default function SignupPage() {
  const [state, action, pending] = useActionState(signup, undefined)

  return (
    <main className="min-h-screen bg-[#09090b] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">

        {/* Logo */}
        <div className="flex flex-col items-center mb-10">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#C79A54] to-[#A67C3D] flex items-center justify-center shadow-lg shadow-[#C79A54]/30 mb-4">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="12" cy="12" r="8" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeDasharray="43 7" transform="rotate(-46 12 12)" />
            </svg>
          </div>
          <h1 className="text-white"><Wordmark className="text-2xl" /></h1>
          <p className="text-sm text-zinc-400 mt-1">Crie sua conta e teste grátis por {TRIAL_DIAS} dias, sem cartão</p>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-8 shadow-2xl">
          <form action={action} className="flex flex-col gap-5">

            <div className="flex flex-col gap-1.5">
              <label htmlFor="nome_loja" className="text-sm font-medium text-zinc-300">Nome da loja</label>
              <input
                id="nome_loja" name="nome_loja" type="text" required
                placeholder="Ex: Moda Center"
                className="bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20"
              />
            </div>


            <div className="flex flex-col gap-1.5">
              <label htmlFor="nome_dono" className="text-sm font-medium text-zinc-300">Seu nome</label>
              <input
                id="nome_dono" name="nome_dono" type="text" autoComplete="name"
                placeholder="Ex: Maria"
                className="bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="whatsapp_dono" className="text-sm font-medium text-zinc-300">Seu WhatsApp <span className="text-zinc-500 font-normal">(avisos da loja)</span></label>
              <input
                id="whatsapp_dono" name="whatsapp_dono" type="tel" inputMode="tel" autoComplete="tel"
                placeholder="Ex: (77) 99999-0000"
                className="bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-sm font-medium text-zinc-300">E-mail</label>
              <input
                id="email" name="email" type="email" autoComplete="email" required
                placeholder="seu@email.com"
                className="bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="text-sm font-medium text-zinc-300">Senha</label>
              <input
                id="password" name="password" type="password" autoComplete="new-password" required
                placeholder="Mínimo 6 caracteres"
                className="bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20"
              />
            </div>


            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-zinc-300 mb-1">Plano depois do teste grátis</legend>
              {(Object.keys(PLANOS_ENTRADA) as PlanoEntradaId[]).map((id) => (
                <label key={id} className="flex items-center justify-between gap-3 bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3 cursor-pointer has-checked:border-[#C79A54] has-checked:bg-[#C79A54]/10">
                  <span className="flex items-center gap-2.5">
                    <input type="radio" name="plano" value={id} defaultChecked={id === 'essencial'} className="accent-[#C79A54]" />
                    <span>
                      <span className="block text-sm font-semibold text-white">{PLANOS_ENTRADA[id].nome}</span>
                      <span className="block text-xs text-zinc-500">{PLANOS_ENTRADA[id].resumo}</span>
                    </span>
                  </span>
                  <span className="text-sm text-white whitespace-nowrap">R$ {PLANOS_ENTRADA[id].preco}<span className="text-xs text-zinc-500">/mês</span></span>
                </label>
              ))}
              <p className="text-xs text-zinc-500">Você não paga nada agora e pode trocar de plano depois.</p>
            </fieldset>

            {state?.error && (
              <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-2.5">
                {state.error}
              </p>
            )}

            {state?.success && (
              <p className="text-sm text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-4 py-2.5">
                {state.success}
              </p>
            )}

            <button
              type="submit" disabled={pending}
              className="mt-1 w-full bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-60 disabled:cursor-not-allowed text-[#16151A] font-semibold rounded-lg py-2.5 text-sm transition shadow-lg shadow-[#C79A54]/20 cursor-pointer"
            >
              {pending ? 'Criando conta...' : 'Criar conta e começar grátis'}
            </button>

            <p className="text-xs text-zinc-600 text-center leading-relaxed">
              Ao criar uma conta você concorda com nossos{' '}
              <Link href="/termos" className="text-zinc-400 hover:text-zinc-300 underline">Termos de Uso</Link>
              {' '}e{' '}
              <Link href="/privacidade" className="text-zinc-400 hover:text-zinc-300 underline">Política de Privacidade</Link>.
            </p>
          </form>
        </div>

        <p className="text-center text-sm text-zinc-500 mt-6">
          Já tem uma conta?{' '}
          <Link href="/login" className="text-[#C79A54] hover:text-[#E0B36A] transition font-medium">
            Entrar
          </Link>
        </p>
      </div>
    </main>
  )
}
