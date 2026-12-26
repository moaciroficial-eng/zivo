import { redirect, notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getModo } from '@/lib/modo'
import ConferenciaClient from './ConferenciaClient'
import { getTenantContext } from '@/lib/tenant'

export default async function ConferenciaPage({
  params,
}: {
  params: Promise<{ grupoId: string }>
}) {
  const { grupoId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { data: produtos } = await supabase
    .from('estoque')
    .select('*')
    .eq('nfe_grupo_id', grupoId)
    .eq('user_id', tenantId)
    .order('nome')

  if (!produtos?.length) notFound()

  const modo = await getModo()

  return (
    <ConferenciaClient
      user={{ id: tenantId, email: user.email ?? '' }}
      grupoId={grupoId}
      produtos={produtos}
      modo={modo}
    />
  )
}
