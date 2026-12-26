import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import CondicionalClient from './CondicionalClient'
import { getTenantContext } from '@/lib/tenant'

export default async function CondicionalPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { data: produtos } = await supabase
    .from('estoque')
    .select('*')
    .eq('user_id', tenantId)
    .eq('status', 'em_condicional')
    .order('condicional_desde', { ascending: true })

  return (
    <CondicionalClient
      user={{ id: tenantId, email: user.email ?? '' }}
      initialProdutos={produtos ?? []}
    />
  )
}
