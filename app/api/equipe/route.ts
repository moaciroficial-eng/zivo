import { NextRequest, NextResponse } from 'next/server'
import { randomBytes, createHash } from 'crypto'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { ehRole, podeGerenciarMembro, tabelaAusente, ROTULO_ROLE } from '@/lib/tenant-core'
import { limitesDoPlano } from '@/lib/assinatura'
import { rateLimitDistribuido } from '@/lib/rate-limit-db'
import { ipDaRequisicao } from '@/lib/rate-limit'

/* Equipe da loja (Fase 4): membros com login próprio e papel,
   substituindo o PIN da funcionária. Convite por link (token de
   uso único, guardado só como hash, validade 7 dias) — o dono
   manda o link pelo WhatsApp; não dependemos de e-mail transacional. */

export async function GET() {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  if (!ctx.pode('equipe.gerenciar')) {
    return NextResponse.json({ ok: false, erro: 'Só dono/administrador gerencia a equipe.' }, { status: 403 })
  }
  const admin = adminClient()
  if (!ctx.organizationId) {
    return NextResponse.json({
      ok: true, aguardandoMigration: true,
      membros: [{ id: 'dono', email: ctx.user.email, role: 'owner', status: 'ativo', rotulo: ROTULO_ROLE.owner }],
      limite: null,
    })
  }
  const [{ data: membros, error }, { data: ass }] = await Promise.all([
    admin.from('organization_members')
      .select('id, user_id, email, role, status, convite_expira_em, aceito_em, criado_em')
      .eq('organization_id', ctx.organizationId)
      .neq('status', 'revogado')
      .order('criado_em', { ascending: true }),
    admin.from('assinaturas').select('plano, status').eq('user_id', ctx.tenantId).maybeSingle(),
  ])
  if (error) return NextResponse.json({ ok: false, erro: 'Não consegui listar a equipe.' }, { status: 500 })
  const limite = ctx.isento ? null : limitesDoPlano(ass?.plano ?? null, ass?.status).membros
  return NextResponse.json({
    ok: true, limite,
    membros: (membros ?? []).map((m: Record<string, unknown>) => ({ ...m, rotulo: ROTULO_ROLE[m.role as keyof typeof ROTULO_ROLE] ?? m.role })),
  })
}

export async function POST(request: NextRequest) {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  if (!ctx.pode('equipe.gerenciar')) {
    return NextResponse.json({ ok: false, erro: 'Só dono/administrador convida pra equipe.' }, { status: 403 })
  }
  if (!ctx.organizationId) {
    return NextResponse.json({ ok: false, erro: 'Equipe aguardando a ativação do multi-usuário (migration).' }, { status: 409 })
  }
  if (!(await rateLimitDistribuido(`convite:${ctx.tenantId}:${ipDaRequisicao(request)}`, 20, 3600))) {
    return NextResponse.json({ ok: false, erro: 'Muitos convites em pouco tempo. Tente mais tarde.' }, { status: 429 })
  }

  let body: { email?: string; role?: string }
  try { body = await request.json() } catch { return NextResponse.json({ ok: false, erro: 'Dados inválidos.' }, { status: 400 }) }
  const email = (body.email ?? '').trim().toLowerCase()
  const role = body.role ?? 'member'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ ok: false, erro: 'Informe um e-mail válido do funcionário.' }, { status: 400 })
  }
  if (!ehRole(role) || role === 'owner' || !podeGerenciarMembro(ctx.role, 'member', role)) {
    return NextResponse.json({ ok: false, erro: 'Papel inválido pra convite.' }, { status: 400 })
  }
  if (email === (ctx.user.email ?? '').toLowerCase()) {
    return NextResponse.json({ ok: false, erro: 'Esse e-mail já é o seu login de dono.' }, { status: 400 })
  }

  const admin = adminClient()

  /* Limite de membros do plano (ativos + convites pendentes). */
  if (!ctx.isento) {
    const [{ count }, { data: ass }] = await Promise.all([
      admin.from('organization_members').select('id', { count: 'exact', head: true })
        .eq('organization_id', ctx.organizationId).in('status', ['ativo', 'convite']),
      admin.from('assinaturas').select('plano, status').eq('user_id', ctx.tenantId).maybeSingle(),
    ])
    const limite = limitesDoPlano(ass?.plano ?? null, ass?.status).membros
    if ((count ?? 0) >= limite) {
      return NextResponse.json({ ok: false, erro: `Seu plano permite ${limite} pessoas com login. Faça upgrade pra convidar mais.` }, { status: 402 })
    }
  }

  const token = randomBytes(32).toString('hex')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const expira = new Date(Date.now() + 7 * 86400000).toISOString()

  const { data: existente } = await admin
    .from('organization_members').select('id, status, role')
    .eq('organization_id', ctx.organizationId).ilike('email', email).maybeSingle()

  if (existente?.status === 'ativo') {
    return NextResponse.json({ ok: false, erro: 'Essa pessoa já faz parte da equipe.' }, { status: 409 })
  }

  const registro = {
    organization_id: ctx.organizationId, email, role, status: 'convite',
    convite_token_hash: tokenHash, convite_expira_em: expira, convidado_por: ctx.user.id,
  }
  const { error } = existente
    ? await admin.from('organization_members').update(registro).eq('id', existente.id).eq('organization_id', ctx.organizationId)
    : await admin.from('organization_members').insert(registro)
  if (error) {
    if (tabelaAusente(error)) return NextResponse.json({ ok: false, erro: 'Equipe aguardando a ativação do multi-usuário (migration).' }, { status: 409 })
    return NextResponse.json({ ok: false, erro: 'Não consegui criar o convite.' }, { status: 500 })
  }

  const base = process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin
  return NextResponse.json({ ok: true, link: `${base}/convite/${token}`, expiraEm: expira })
}
