'use client'

import Link from 'next/link'
import { Wordmark } from '@/app/components/Wordmark'

/* Tela de erro do Terny — aparece quando algo quebra numa tela,
   no lugar da tela padrão (em inglês) do Next. */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F4EFE7] flex items-center justify-center px-6">
      <div className="text-center max-w-md">
        <p className="text-white mb-6"><Wordmark className="text-2xl" /></p>
        <h1 className="text-xl font-semibold mb-2">Algo deu errado por aqui</h1>
        <p className="text-zinc-500 text-sm mb-8">
          A tela não carregou como devia. Tente de novo — se continuar, volte ao painel e tente em alguns minutos.
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={() => reset()}
            className="inline-flex items-center gap-2 bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:opacity-90 text-[#16151A] font-semibold rounded-xl px-6 py-2.5 text-sm transition cursor-pointer"
          >
            Tentar de novo
          </button>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 border border-zinc-700 hover:border-zinc-500 text-zinc-300 font-semibold rounded-xl px-6 py-2.5 text-sm transition"
          >
            Ir para o Dashboard
          </Link>
        </div>
      </div>
    </div>
  )
}
