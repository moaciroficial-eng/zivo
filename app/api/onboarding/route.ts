import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext, garantirOrganizacao } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { lerSegredos } from '@/lib/segredos'

/* Onboarding de loja nova (Fase 4): signup → organização →
   configurações mínimas → WhatsApp. Esta rota salva o mínimo no
   servidor (contexto de tenant, não user.id solto do navegador) e
   devolve o checklist do que falta (WhatsApp Meta, equipe, plano). */

export async function GET() {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  const admin = adminClient()
  const [{ data: cfg }, segredos, { data: ass }] = await Promise.all([
    admin.from('loja_config').select('nome_loja, endereco, horario, owner_phone, meta_phone_number_id')
      .eq('user_id', ctx.tenantId).maybeSingle(),
    lerSegredos(admin, ctx.tenantId),
    admin.from('assinaturas').select('plano, status, trial_ate').eq('user_id', ctx.tenantId).maybeSingle(),
  ])
  return NextResponse.json({
    ok: true,
    organizacaoId: ctx.organizationId,
    papel: ctx.role,
    checklist: {
      lojaConfigurada: !!(cfg?.nome_loja && cfg?.endereco && cfg?.horario),
      whatsappConfigurado: !!(cfg?.meta_phone_number_id && segredos.meta_access_token),
      assinatura: ass?.status ?? null,
      trialAte: ass?.trial_ate ?? null,
    },
    loja: cfg ?? null,
  })
}

export async function POST(request: NextRequest) {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  if (!ctx.pode('configuracoes.editar')) {
    return NextResponse.json({ ok: false, erro: 'Só dono/administrador configura a loja.' }, { status: 403 })
  }
  let body: { nomeLoja?: string; endereco?: string; horario?: string; ownerPhone?: string }
  try { body = await request.json() } catch { return NextResponse.json({ ok: false, erro: 'Dados inválidos.' }, { status: 400 }) }

  const nomeLoja = (body.nomeLoja ?? '').trim().slice(0, 120)
  if (!nomeLoja) return NextResponse.json({ ok: false, erro: 'Informe o nome da loja.' }, { status: 400 })

  const admin = adminClient()
  await garantirOrganizacao(admin, ctx.user, nomeLoja)

  const dados: Record<string, unknown> = { user_id: ctx.tenantId, nome_loja: nomeLoja }
  if (body.endereco?.trim()) dados.endereco = body.endereco.trim().slice(0, 300)
  if (body.horario?.trim()) dados.horario = body.horario.trim().slice(0, 200)
  if (body.ownerPhone?.trim()) dados.owner_phone = body.ownerPhone.replace(/\D/g, '').slice(0, 15)

  const { error } = await admin.from('loja_config').upsert(dados, { onConflict: 'user_id' })
  if (error) return NextResponse.json({ ok: false, erro: 'Não consegui salvar. Tente de novo.' }, { status: 500 })

  /* Mantém o nome da organização em sincronia com o da loja. */
  if (ctx.organizationId) {
    await admin.from('organizations').update({ nome: nomeLoja }).eq('id', ctx.organizationId)
      .then(() => {}, () => {})
  }
  return NextResponse.json({ ok: true, proximoPasso: '/configuracoes/loja' })
}
