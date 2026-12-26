import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { ehRole, podeGerenciarMembro } from '@/lib/tenant-core'

/* Altera papel ou revoga membro — sempre dentro da organização do
   contexto (id de outra loja = 404, regra anti-IDOR). */

async function carregarMembro(ctxOrganizationId: string, id: string) {
  const admin = adminClient()
  const { data } = await admin
    .from('organization_members').select('id, user_id, email, role, status')
    .eq('id', id).eq('organization_id', ctxOrganizationId).maybeSingle()
  return { admin, membro: data }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  if (!ctx.pode('equipe.gerenciar') || !ctx.organizationId) {
    return NextResponse.json({ ok: false, erro: 'Sem permissão pra gerenciar a equipe.' }, { status: 403 })
  }
  const { id } = await params
  const { admin, membro } = await carregarMembro(ctx.organizationId, id)
  if (!membro) return NextResponse.json({ ok: false, erro: 'Membro não encontrado.' }, { status: 404 })

  let body: { role?: string }
  try { body = await request.json() } catch { return NextResponse.json({ ok: false, erro: 'Dados inválidos.' }, { status: 400 }) }
  if (!ehRole(body.role) || body.role === 'owner') {
    return NextResponse.json({ ok: false, erro: 'Papel inválido.' }, { status: 400 })
  }
  if (!podeGerenciarMembro(ctx.role, membro.role, body.role)) {
    return NextResponse.json({ ok: false, erro: 'Você não pode alterar o papel dessa pessoa.' }, { status: 403 })
  }
  const { error } = await admin.from('organization_members')
    .update({ role: body.role }).eq('id', id).eq('organization_id', ctx.organizationId)
  if (error) return NextResponse.json({ ok: false, erro: 'Não consegui alterar o papel.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  if (!ctx.pode('equipe.gerenciar') || !ctx.organizationId) {
    return NextResponse.json({ ok: false, erro: 'Sem permissão pra gerenciar a equipe.' }, { status: 403 })
  }
  const { id } = await params
  const { admin, membro } = await carregarMembro(ctx.organizationId, id)
  if (!membro) return NextResponse.json({ ok: false, erro: 'Membro não encontrado.' }, { status: 404 })
  if (membro.user_id === ctx.user.id) {
    return NextResponse.json({ ok: false, erro: 'Você não pode remover a si mesmo.' }, { status: 400 })
  }
  if (!podeGerenciarMembro(ctx.role, membro.role)) {
    return NextResponse.json({ ok: false, erro: 'Você não pode remover essa pessoa.' }, { status: 403 })
  }
  /* Revoga (não apaga): histórico e auditoria ficam. */
  const { error } = await admin.from('organization_members')
    .update({ status: 'revogado', convite_token_hash: null })
    .eq('id', id).eq('organization_id', ctx.organizationId)
  if (error) return NextResponse.json({ ok: false, erro: 'Não consegui remover.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
