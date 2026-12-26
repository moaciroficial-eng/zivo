import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { COOKIE_MODO, hashPin } from '@/lib/modo'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { lerSegredos } from '@/lib/segredos'
import { rateLimitDistribuido } from '@/lib/rate-limit-db'
import { ipDaRequisicao } from '@/lib/rate-limit'

/* Sai do modo funcionária de volta ao modo dono — exige o PIN do dono. */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })

  const { pin } = await request.json() as { pin?: string }
  if (!pin?.trim()) return NextResponse.json({ ok: false, erro: 'Digite o PIN.' })

  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id
  /* Funcionário com login próprio (member) não sai do modo restrito
     por PIN — o papel manda. PIN é só pro balcão no login do dono. */
  if (ctx && ctx.role === 'member') {
    return NextResponse.json({ ok: false, erro: 'Seu acesso é de funcionário. Fale com o dono da loja.' }, { status: 403 })
  }
  if (!(await rateLimitDistribuido(`pin-sair:${tenantId}:${ipDaRequisicao(request)}`, 10, 900))) {
    return NextResponse.json({ ok: false, erro: 'Muitas tentativas. Aguarde alguns minutos.' }, { status: 429 })
  }
  const segredos = await lerSegredos(adminClient(), tenantId)

  if (!segredos.modo_pin_hash) {
    // Sem PIN configurado: não há trava — libera (dono ainda não protegeu)
    const store = await cookies()
    store.delete(COOKIE_MODO)
    return NextResponse.json({ ok: true })
  }

  if (hashPin(tenantId, pin) !== segredos.modo_pin_hash) {
    return NextResponse.json({ ok: false, erro: 'PIN incorreto.' }, { status: 403 })
  }

  const store = await cookies()
  store.delete(COOKIE_MODO)
  return NextResponse.json({ ok: true })
}
