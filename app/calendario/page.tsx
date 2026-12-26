import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import CalendarioClient from './CalendarioClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'Calendário — Terny' }

export default async function CalendarioPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const [{ data: eventos }, { data: clientes }] = await Promise.all([
    supabase.from('eventos').select('*').order('data'),
    supabase.from('clientes').select('id, nome, data_nascimento, dia_pagamento').order('nome'),
  ])

  return (
    <CalendarioClient
      user={{ id: tenantId, email: user.email ?? '' }}
      initialEventos={eventos ?? []}
      clientes={clientes ?? []}
    />
  )
}
