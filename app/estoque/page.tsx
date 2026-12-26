import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getModo } from '@/lib/modo'
import EstoqueClient from './EstoqueClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'Estoque — Terny' }

export default async function EstoquePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const [{ data: produtos }, { data: fotos }] = await Promise.all([
    supabase.from('estoque').select('*').order('nome'),
    supabase.from('biblioteca_fotos').select('url, estoque_ids'),
  ])

  // Mapa produtoId → url da foto
  const fotoMap: Record<string, string> = {}
  for (const f of fotos ?? []) {
    for (const id of f.estoque_ids ?? []) {
      if (!fotoMap[id]) fotoMap[id] = f.url
    }
  }

  const modo = await getModo()

  return (
    <EstoqueClient
      user={{ id: tenantId, email: user.email ?? '' }}
      initialProdutos={produtos ?? []}
      fotoMap={fotoMap}
      modo={modo}
    />
  )
}
