import { NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { verificarAcessoLoja, limitesDoPlano } from '@/lib/assinatura'
import { mesAtual } from '@/lib/uso-ia'

/* Estado da assinatura + uso/limites da loja do contexto.
   É também o que o banner de carência/bloqueio consulta. */
export async function GET() {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  const admin = adminClient()
  const acesso = await verificarAcessoLoja(admin, ctx.tenantId, { isentoContexto: ctx.isento })
  const limites = limitesDoPlano(acesso.assinatura?.plano ?? null, acesso.assinatura?.status)

  const [{ data: uso }, { count: membros }, { count: produtos }, { count: clientes }] = await Promise.all([
    admin.from('uso_mensal').select('ia_chamadas').eq('user_id', ctx.tenantId).eq('mes', mesAtual()).maybeSingle(),
    ctx.organizationId
      ? admin.from('organization_members').select('id', { count: 'exact', head: true })
          .eq('organization_id', ctx.organizationId).in('status', ['ativo', 'convite'])
      : Promise.resolve({ count: 1 }),
    admin.from('estoque').select('id', { count: 'exact', head: true }).eq('user_id', ctx.tenantId),
    admin.from('clientes').select('id', { count: 'exact', head: true }).eq('user_id', ctx.tenantId),
  ])

  return NextResponse.json({
    ok: true,
    plano: acesso.assinatura?.plano ?? null,
    status: acesso.assinatura?.status ?? null,
    isento: ctx.isento || acesso.assinatura?.isento === true,
    ativo: acesso.ativo, bloqueado: acesso.bloqueado,
    emTrial: acesso.emTrial, diasTrial: acesso.diasTrial,
    emCarencia: acesso.emCarencia, diasCarencia: acesso.diasCarencia,
    rotulo: acesso.rotulo,
    trialAte: acesso.assinatura?.trial_ate ?? null,
    proximoVencimento: acesso.assinatura?.proximo_vencimento ?? null,
    limites: ctx.isento ? null : limites,
    uso: { iaMes: uso?.ia_chamadas ?? 0, membros: membros ?? 0, produtos: produtos ?? 0, clientes: clientes ?? 0 },
  })
}
