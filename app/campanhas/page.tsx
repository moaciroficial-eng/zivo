import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import CampanhasClient from './CampanhasClient'
import { proximasDatas } from '@/lib/datas-comemorativas'
import { getTenantContext } from '@/lib/tenant'

export default async function CampanhasPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { data: campanhas } = await supabase
    .from('campanhas').select('id, nome, objetivo, produto_marca, copy_whatsapp, status, created_at')
    .eq('user_id', tenantId).order('created_at', { ascending: false }).limit(30)

  /* Sempre as próximas datas (mesmo distantes) pra ele priorizar */
  const datas = proximasDatas(400).slice(0, 3)

  return <CampanhasClient campanhas={campanhas ?? []} datas={datas} />
}
