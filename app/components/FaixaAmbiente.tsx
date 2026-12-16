import { classificarAmbiente } from '@/lib/ambiente'

/* Faixa de aviso de ambiente — Server Component, lê o ambiente no servidor
   (VERCEL_ENV não é público, então não dá pra decidir isso no navegador).
   Em produção devolve null: nenhuma faixa, nenhum impacto visual pra
   cliente da loja nem pro clube público.
   Fora de produção ela aparece em todas as telas de propósito: se alguém
   abrir o preview do clube/loja apontando pro banco de produção, o aviso
   tem que estar lá também. Ver docs/ambiente-teste.md. */
export default function FaixaAmbiente() {
  const { faixa, mensagemFaixa } = classificarAmbiente({
    VERCEL_ENV: process.env.VERCEL_ENV,
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  })

  if (!faixa || !mensagemFaixa) return null

  if (faixa === 'perigo') {
    return (
      <div
        role="alert"
        className="sticky top-0 z-[70] bg-red-700 px-4 py-2.5 text-center text-sm font-bold text-white"
      >
        ⚠️ {mensagemFaixa}
      </div>
    )
  }

  return (
    <div className="sticky top-0 z-[70] bg-zinc-800 px-4 py-1.5 text-center text-xs font-medium text-zinc-300">
      {mensagemFaixa}
    </div>
  )
}
