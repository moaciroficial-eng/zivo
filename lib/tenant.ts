import { cache } from 'react'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { adminClient } from '@/lib/supabase/admin'
import { ehFundador } from '@/lib/fundador'
import {
  resolverContexto, pode, tabelaAusente,
  type ContextoResolvido, type Membership, type Permissao, type Role,
} from '@/lib/tenant-core'

/* ══════════════════════════════════════════════════════════════
   CONTEXTO DE TENANT — helper único (Fase 4)

   Toda rota/página autenticada resolve aqui: quem é o usuário,
   de qual loja ele está falando (tenantId = user_id físico do
   dono) e qual o papel dele. Substitui o padrão espalhado
   `getUser() + .eq('user_id', user.id)`, que assumia 1 login =
   1 loja e quebrava (ou vazava) com funcionário logado.

   Compatibilidade (não derrubar a Moca.us):
   - pré-migration (tabelas organizations/members ausentes):
     contexto legado, tenantId = próprio id, role owner;
   - dono atual pós-migration: membership owner da organização
     dele (backfill) → mesmo tenantId de sempre;
   - usuário novo sem organização: provisiona organização +
     membership owner + assinatura trial na primeira entrada
     (exceto se tiver convite pendente — aí ele entra na loja
     que o convidou, sem ganhar uma loja vazia).
   ══════════════════════════════════════════════════════════════ */

export const COOKIE_ORG = 'terny_org'

export type TenantContext = ContextoResolvido & {
  user: { id: string; email: string | null }
  /** atalho: tenantId === user.id (dono falando da própria loja) */
  ehDonoDaLoja: boolean
  pode: (permissao: Permissao) => boolean
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function carregarMemberships(admin: any, userId: string): Promise<Membership[] | null> {
  const { data, error } = await admin
    .from('organization_members')
    .select('organization_id, role, status, organizations!inner(owner_user_id, status, isento)')
    .eq('user_id', userId)
    .eq('status', 'ativo')
  if (error) {
    if (tabelaAusente(error)) return null  // pré-migration
    console.error('[tenant] erro ao carregar memberships', error.message)
    return null
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((m: any) => ({
    organizationId: m.organization_id,
    ownerUserId: m.organizations?.owner_user_id,
    role: m.role as Role,
    status: m.status,
    organizationStatus: m.organizations?.status ?? null,
    isento: m.organizations?.isento ?? false,
  })).filter((m: Membership) => !!m.ownerUserId)
}

/* Provisiona organização do usuário novo (signup → organização →
   assinatura trial). Idempotente: unique(owner_user_id) +
   unique(organization_id, user_id) seguram corrida. Fundador nasce
   isento — a Moca.us nunca é bloqueada por billing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function garantirOrganizacao(admin: any, user: { id: string; email: string | null }, nomeLoja?: string | null): Promise<string | null> {
  try {
    const { data: existente, error: erroBusca } = await admin
      .from('organizations').select('id').eq('owner_user_id', user.id).maybeSingle()
    if (erroBusca) return null  // pré-migration: nada a fazer
    let orgId: string | null = existente?.id ?? null

    if (!orgId) {
      let nome = (nomeLoja ?? '').trim()
      if (!nome) {
        const { data: cfg } = await admin.from('loja_config').select('nome_loja').eq('user_id', user.id).maybeSingle()
        nome = (cfg?.nome_loja ?? '').trim() || 'Minha loja'
      }
      const { data: criada, error } = await admin
        .from('organizations')
        .insert({ owner_user_id: user.id, nome, isento: ehFundador(user.email) })
        .select('id').single()
      if (error) {
        // corrida: outra requisição criou — relê
        const { data: relida } = await admin.from('organizations').select('id').eq('owner_user_id', user.id).maybeSingle()
        orgId = relida?.id ?? null
      } else {
        orgId = criada.id
      }
    }
    if (!orgId) return null

    await admin.from('organization_members').upsert(
      { organization_id: orgId, user_id: user.id, email: user.email, role: 'owner', status: 'ativo', aceito_em: new Date().toISOString() },
      { onConflict: 'organization_id,user_id', ignoreDuplicates: true },
    )
    /* Assinatura trial (se ainda não tem). Isento pro fundador. */
    const { data: ass } = await admin.from('assinaturas').select('user_id').eq('user_id', user.id).maybeSingle()
    if (!ass) {
      await admin.from('assinaturas').insert({ user_id: user.id, organization_id: orgId, isento: ehFundador(user.email) })
        .then(() => {}, async () => {
          // pré-migration parcial (sem colunas novas): tenta o formato antigo
          await admin.from('assinaturas').insert({ user_id: user.id }).then(() => {}, () => {})
        })
    }
    return orgId
  } catch {
    return null
  }
}

async function resolver(): Promise<TenantContext | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const admin = adminClient()
  let memberships = await carregarMemberships(admin, user.id)

  if (memberships !== null && memberships.length === 0) {
    /* Sem membership: ou é loja nova (provisiona), ou funcionário com
       convite pendente (não provisiona — ele aceita o convite), ou
       dono legado ainda sem backfill (provisiona = backfill preguiçoso). */
    let temConvitePendente = false
    if (user.email) {
      const { data: convite } = await admin
        .from('organization_members').select('id')
        .ilike('email', user.email).eq('status', 'convite').limit(1)
      temConvitePendente = (convite ?? []).length > 0
    }
    if (!temConvitePendente) {
      await garantirOrganizacao(admin, { id: user.id, email: user.email ?? null })
      memberships = await carregarMemberships(admin, user.id)
    }
  }

  const store = await cookies()
  const preferida = store.get(COOKIE_ORG)?.value ?? null
  const resolvido = resolverContexto(user.id, memberships ?? [], preferida)

  return {
    ...resolvido,
    /* Fundador falando da própria loja é isento mesmo pré-backfill. */
    isento: resolvido.isento || (resolvido.tenantId === user.id && ehFundador(user.email)),
    user: { id: user.id, email: user.email ?? null },
    ehDonoDaLoja: resolvido.tenantId === user.id,
    pode: (permissao: Permissao) => pode(resolvido.role, permissao),
  }
}

/* Cache por requisição: várias chamadas na mesma rota/página = 1 resolução. */
export const getTenantContext = cache(resolver)
