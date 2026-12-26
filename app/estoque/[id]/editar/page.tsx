import { redirect, notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getModo } from '@/lib/modo'
import EstoqueFormPage from '../../_components/EstoqueFormPage'
import { getTenantContext } from '@/lib/tenant'

type SP = Promise<Record<string, string | undefined>>

export default async function EditarEstoquePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: SP
}) {
  const { id } = await params
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { data: produto } = await supabase
    .from('estoque')
    .select('*')
    .eq('id', id)
    .eq('user_id', tenantId)
    .single()

  if (!produto) notFound()

  const modo = await getModo()

  return <EstoqueFormPage user={{ id: tenantId, email: user.email ?? '' }} produto={produto} scanParams={sp} modo={modo} />
}
