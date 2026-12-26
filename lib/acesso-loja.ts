import { NextResponse } from 'next/server'
import { adminClient } from '@/lib/supabase/admin'
import { verificarAcessoLoja } from '@/lib/assinatura'
import { consumirCotaIA } from '@/lib/uso-ia'
import type { TenantContext } from '@/lib/tenant'

/* Gate de billing pras rotas que custam/operam (IA do painel, envio
   manual, disparo): assinatura inativa além da carência → 402 com
   caminho pra regularizar. Loja isenta nunca cai aqui. Retorna a
   resposta de bloqueio ou null (pode seguir). */
export async function bloqueioBilling(ctx: TenantContext): Promise<NextResponse | null> {
  const acesso = await verificarAcessoLoja(adminClient(), ctx.tenantId, { isentoContexto: ctx.isento })
  if (!acesso.bloqueado) return null
  return NextResponse.json(
    { ok: false, erro: `${acesso.rotulo}. Regularize a assinatura em /assinatura pra voltar a usar.`, bloqueado: true },
    { status: 402 },
  )
}

/* Gate de IA do painel: billing + cota mensal do plano. */
export async function bloqueioIA(ctx: TenantContext): Promise<NextResponse | null> {
  const billing = await bloqueioBilling(ctx)
  if (billing) return billing
  const cota = await consumirCotaIA(ctx.tenantId, { isento: ctx.isento })
  if (!cota.permitido) {
    return NextResponse.json(
      { ok: false, erro: `Limite de IA do plano atingido neste mês (${cota.uso}/${cota.limite}). Faça upgrade em /assinatura.`, bloqueado: true },
      { status: 402 },
    )
  }
  return null
}
