import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { cobrancaConfigurada, garantirAssinatura, resumoAssinatura } from '@/lib/assinatura'
import { adminSupabase } from '@/lib/assinatura-servidor'
import AssinaturaClient from './AssinaturaClient'

export const metadata: Metadata = { title: 'Assinatura — Terny' }

export default async function AssinaturaPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; bloqueado?: string }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { ok, bloqueado } = await searchParams
  const a = await garantirAssinatura(adminSupabase(), user.id)
  const resumo = resumoAssinatura(a, { email: user.email })

  return (
    <AssinaturaClient
      planoAtual={a.plano}
      status={a.status}
      resumo={resumo}
      cobrancaAtiva={cobrancaConfigurada()}
      voltouDoCheckout={ok === '1'}
      veioBloqueado={bloqueado === '1'}
    />
  )
}
