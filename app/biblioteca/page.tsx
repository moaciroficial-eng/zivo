import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import BibliotecaClient from './BibliotecaClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'Biblioteca — Terny' }

export default async function BibliotecaPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const [{ data: fotos }, { data: estoque }] = await Promise.all([
    supabase.from('biblioteca_fotos').select('*').order('created_at', { ascending: false }),
    supabase.from('estoque').select('id, nome, marca, codigo_barras').order('nome'),
  ])

  return (
    <BibliotecaClient
      user={{ id: tenantId, email: user.email ?? '' }}
      initialFotos={fotos ?? []}
      estoqueItems={estoque ?? []}
    />
  )
}
