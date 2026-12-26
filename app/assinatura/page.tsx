import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { adminClient } from '@/lib/supabase/admin'
import { getTenantContext } from '@/lib/tenant'
import { garantirAssinatura, verificarAcessoLoja, limitesDoPlano } from '@/lib/assinatura'
import { mesAtual } from '@/lib/uso-ia'
import AssinaturaClient from './AssinaturaClient'

export const metadata: Metadata = { title: 'Assinatura — Terny' }

export default async function AssinaturaPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id
  const admin = adminClient()
  const a = await garantirAssinatura(admin, tenantId, ctx?.organizationId, ctx?.isento)
  const acesso = await verificarAcessoLoja(admin, tenantId, { isentoContexto: ctx?.isento })
  const limites = limitesDoPlano(a.plano, a.status)

  const [{ data: uso }, { count: membros }, { count: produtos }, { count: clientes }] = await Promise.all([
    admin.from('uso_mensal').select('ia_chamadas').eq('user_id', tenantId).eq('mes', mesAtual()).maybeSingle(),
    ctx?.organizationId
      ? admin.from('organization_members').select('id', { count: 'exact', head: true })
          .eq('organization_id', ctx.organizationId).in('status', ['ativo', 'convite'])
      : Promise.resolve({ count: 1 }),
    admin.from('estoque').select('id', { count: 'exact', head: true }).eq('user_id', tenantId),
    admin.from('clientes').select('id', { count: 'exact', head: true }).eq('user_id', tenantId),
  ])

  return (
    <AssinaturaClient
      planoAtual={a.plano}
      status={a.status}
      resumo={acesso}
      isento={ctx?.isento === true || a.isento === true}
      podeGerenciar={ctx?.pode('assinatura.gerenciar') ?? true}
      limites={ctx?.isento ? null : limites}
      uso={{ iaMes: uso?.ia_chamadas ?? 0, membros: membros ?? 0, produtos: produtos ?? 0, clientes: clientes ?? 0 }}
    />
  )
}
