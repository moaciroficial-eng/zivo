import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createHash } from 'crypto'
import { createClient } from '@/lib/supabase/server'
import { adminClient } from '@/lib/supabase/admin'
import { COOKIE_ORG } from '@/lib/tenant'
import { rateLimitDistribuido } from '@/lib/rate-limit-db'
import { ipDaRequisicao } from '@/lib/rate-limit'

/* Aceita convite de equipe: exige login com o MESMO e-mail do
   convite, token válido e não expirado. Vira membro ativo e a
   loja convidante vira a organização ativa da sessão. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, erro: 'Entre ou crie sua conta primeiro.' }, { status: 401 })

  if (!(await rateLimitDistribuido(`aceitar-convite:${user.id}:${ipDaRequisicao(request)}`, 10, 3600))) {
    return NextResponse.json({ ok: false, erro: 'Muitas tentativas. Tente mais tarde.' }, { status: 429 })
  }

  let body: { token?: string }
  try { body = await request.json() } catch { return NextResponse.json({ ok: false, erro: 'Dados inválidos.' }, { status: 400 }) }
  const token = (body.token ?? '').trim()
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return NextResponse.json({ ok: false, erro: 'Convite inválido.' }, { status: 400 })
  }
  const tokenHash = createHash('sha256').update(token).digest('hex')

  const admin = adminClient()
  const { data: membro } = await admin
    .from('organization_members')
    .select('id, organization_id, email, role, status, convite_expira_em')
    .eq('convite_token_hash', tokenHash).eq('status', 'convite').maybeSingle()

  if (!membro) return NextResponse.json({ ok: false, erro: 'Convite não encontrado ou já usado.' }, { status: 404 })
  if (membro.convite_expira_em && new Date(membro.convite_expira_em).getTime() < Date.now()) {
    return NextResponse.json({ ok: false, erro: 'Convite expirado. Peça um novo link pro dono da loja.' }, { status: 410 })
  }
  if ((membro.email ?? '').toLowerCase() !== (user.email ?? '').toLowerCase()) {
    return NextResponse.json({ ok: false, erro: 'Este convite é pra outro e-mail. Entre com o e-mail convidado.' }, { status: 403 })
  }

  const { error } = await admin.from('organization_members')
    .update({
      user_id: user.id, status: 'ativo', convite_token_hash: null,
      aceito_em: new Date().toISOString(),
    })
    .eq('id', membro.id).eq('status', 'convite')
  if (error) return NextResponse.json({ ok: false, erro: 'Não consegui aceitar o convite.' }, { status: 500 })

  const store = await cookies()
  store.set(COOKIE_ORG, membro.organization_id, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 365,
  })
  return NextResponse.json({ ok: true, role: membro.role })
}
