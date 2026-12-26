import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { adminClient } from '@/lib/supabase/admin'
import { ehFundador } from '@/lib/fundador'
import { tabelaAusente } from '@/lib/tenant-core'
import { registrarEventoAssinatura } from '@/lib/assinatura'

/* ══════════════════════════════════════════════════════════════
   ADMIN GLOBAL DA PLATAFORMA (separado do admin da loja)

   Gate forte: só e-mail fundador (FOUNDER_EMAIL). Lista lojas/
   organizações + assinaturas + métricas básicas; bloqueia/
   desbloqueia loja e ajusta plano/status — tudo auditado em
   admin_audit_logs. Loja isenta (fundadora/Moca.us) não pode ser
   bloqueada nem por aqui.
   ══════════════════════════════════════════════════════════════ */

async function exigirFundador() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !ehFundador(user.email)) return null
  return user
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function auditar(admin: any, atorEmail: string | null, acao: string, alvoUserId: string | null, detalhe: Record<string, unknown>) {
  try {
    await admin.from('admin_audit_logs').insert({
      ator_email: atorEmail, acao, alvo_user_id: alvoUserId, detalhe,
    })
  } catch { /* pré-migration: auditoria entra com a tabela */ }
}

export async function GET() {
  const fundador = await exigirFundador()
  if (!fundador) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 403 })
  const admin = adminClient()

  const [{ data: orgs, error: erroOrgs }, { data: configs }, { data: assinaturas }] = await Promise.all([
    admin.from('organizations').select('id, owner_user_id, nome, status, isento, criado_em').order('criado_em', { ascending: true }).limit(500),
    admin.from('loja_config').select('user_id, nome_loja, owner_phone, processamento_ativo, meta_phone_number_id').limit(500),
    admin.from('assinaturas').select('user_id, plano, status, trial_ate, proximo_vencimento, isento').limit(500),
  ])

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cfgPorUser = new Map((configs ?? []).map((c: any) => [c.user_id, c]))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const assPorUser = new Map((assinaturas ?? []).map((a: any) => [a.user_id, a]))

  const aguardandoMigration = !!erroOrgs && tabelaAusente(erroOrgs)
  const base = aguardandoMigration
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? (configs ?? []).map((c: any) => ({ id: null, owner_user_id: c.user_id, nome: c.nome_loja, status: 'ativa', isento: false, criado_em: null }))
    : (orgs ?? [])

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lojas = base.map((o: any) => {
    const cfg = cfgPorUser.get(o.owner_user_id) as Record<string, unknown> | undefined
    const ass = assPorUser.get(o.owner_user_id) as Record<string, unknown> | undefined
    return {
      organizationId: o.id, tenantId: o.owner_user_id,
      nome: o.nome || cfg?.nome_loja || 'Loja sem nome',
      statusOrganizacao: o.status, isento: o.isento === true || ass?.isento === true,
      processamentoAtivo: cfg?.processamento_ativo !== false,
      whatsappConfigurado: !!cfg?.meta_phone_number_id,
      plano: ass?.plano ?? null, statusAssinatura: ass?.status ?? null,
      trialAte: ass?.trial_ate ?? null, proximoVencimento: ass?.proximo_vencimento ?? null,
      criadaEm: o.criado_em,
    }
  })

  const seteDiasAtras = new Date(Date.now() - 7 * 86400000).toISOString()
  const [{ count: mensagens7d }, { count: vendas30d }, { data: logs }] = await Promise.all([
    admin.from('whatsapp_mensagens').select('id', { count: 'exact', head: true }).gte('timestamp', seteDiasAtras),
    admin.from('vendas').select('id', { count: 'exact', head: true }).gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString()),
    admin.from('admin_audit_logs').select('ator_email, acao, alvo_user_id, detalhe, criado_em').order('criado_em', { ascending: false }).limit(50),
  ])

  return NextResponse.json({
    ok: true, aguardandoMigration, lojas,
    metricas: {
      totalLojas: lojas.length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      trial: lojas.filter((l: any) => l.statusAssinatura === 'trial').length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ativas: lojas.filter((l: any) => l.statusAssinatura === 'ativa').length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      inadimplentes: lojas.filter((l: any) => ['inadimplente', 'suspensa'].includes(l.statusAssinatura)).length,
      mensagens7d: mensagens7d ?? 0, vendas30d: vendas30d ?? 0,
    },
    logs: logs ?? [],
  })
}

export async function POST(request: NextRequest) {
  const fundador = await exigirFundador()
  if (!fundador) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 403 })

  let body: { acao?: string; tenantId?: string; plano?: string; status?: string }
  try { body = await request.json() } catch { return NextResponse.json({ ok: false, erro: 'Dados inválidos.' }, { status: 400 }) }
  const { acao, tenantId } = body
  if (!tenantId || !acao) return NextResponse.json({ ok: false, erro: 'Informe ação e loja.' }, { status: 400 })

  const admin = adminClient()
  const { data: org } = await admin.from('organizations')
    .select('id, status, isento').eq('owner_user_id', tenantId).maybeSingle()
  const { data: ass } = await admin.from('assinaturas')
    .select('plano, status, isento').eq('user_id', tenantId).maybeSingle()
  const isento = org?.isento === true || ass?.isento === true || ehFundador(fundador.email) && tenantId === fundador.id

  if (acao === 'bloquear') {
    if (isento) return NextResponse.json({ ok: false, erro: 'Loja fundadora/isenta não pode ser bloqueada.' }, { status: 400 })
    if (org) await admin.from('organizations').update({ status: 'bloqueada' }).eq('id', org.id)
    await admin.from('loja_config').update({ processamento_ativo: false }).eq('user_id', tenantId)
  } else if (acao === 'desbloquear') {
    if (org) await admin.from('organizations').update({ status: 'ativa' }).eq('id', org.id)
    await admin.from('loja_config').update({ processamento_ativo: true }).eq('user_id', tenantId)
  } else if (acao === 'plano') {
    if (body.plano !== 'essencial' && body.plano !== 'pro') {
      return NextResponse.json({ ok: false, erro: 'Plano inválido.' }, { status: 400 })
    }
    await admin.from('assinaturas').upsert(
      { user_id: tenantId, plano: body.plano, atualizado_em: new Date().toISOString() },
      { onConflict: 'user_id' },
    )
  } else if (acao === 'status_assinatura') {
    const validos = ['trial', 'ativa', 'inadimplente', 'cancelada', 'suspensa']
    if (!body.status || !validos.includes(body.status)) {
      return NextResponse.json({ ok: false, erro: 'Status inválido.' }, { status: 400 })
    }
    if (isento && body.status === 'suspensa') {
      return NextResponse.json({ ok: false, erro: 'Loja fundadora/isenta não pode ser suspensa.' }, { status: 400 })
    }
    await admin.from('assinaturas').upsert(
      { user_id: tenantId, status: body.status, atualizado_em: new Date().toISOString() },
      { onConflict: 'user_id' },
    )
    if (body.status === 'suspensa') {
      await admin.from('loja_config').update({ processamento_ativo: false }).eq('user_id', tenantId)
    }
    if (body.status === 'ativa') {
      await admin.from('loja_config').update({ processamento_ativo: true }).eq('user_id', tenantId)
    }
  } else {
    return NextResponse.json({ ok: false, erro: 'Ação desconhecida.' }, { status: 400 })
  }

  await auditar(admin, fundador.email ?? null, acao, tenantId, { plano: body.plano ?? null, status: body.status ?? null })
  await registrarEventoAssinatura(admin, tenantId, `admin_${acao}`, { plano: body.plano ?? null, status: body.status ?? null })
  return NextResponse.json({ ok: true })
}
