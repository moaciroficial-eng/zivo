import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getModo, hashPin } from '@/lib/modo'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { lerSegredos, salvarSegredos } from '@/lib/segredos'
import { rateLimitDistribuido } from '@/lib/rate-limit-db'
import { ipDaRequisicao } from '@/lib/rate-limit'

/* Define/troca o PIN do modo funcionária. Só permitido no modo dono (quem já
   está no modo restrito não pode trocar o PIN). Se já existe um PIN, exige o
   atual pra trocar. */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })

  if ((await getModo()) !== 'dono') {
    return NextResponse.json({ ok: false, erro: 'Saia do modo funcionária para alterar o PIN.' }, { status: 403 })
  }

  const { pin, pinAtual } = await request.json() as { pin?: string; pinAtual?: string }
  if (!pin || !/^\d{4,8}$/.test(pin.trim())) {
    return NextResponse.json({ ok: false, erro: 'O PIN deve ter de 4 a 8 dígitos.' })
  }

  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id
  if (!(await rateLimitDistribuido(`pin:${tenantId}:${ipDaRequisicao(request)}`, 10, 900))) {
    return NextResponse.json({ ok: false, erro: 'Muitas tentativas. Aguarde alguns minutos.' }, { status: 429 })
  }
  const admin = adminClient()
  const segredos = await lerSegredos(admin, tenantId)

  if (segredos.modo_pin_hash) {
    if (!pinAtual || hashPin(tenantId, pinAtual) !== segredos.modo_pin_hash) {
      return NextResponse.json({ ok: false, erro: 'PIN atual incorreto.' }, { status: 403 })
    }
  }

  const r = await salvarSegredos(admin, tenantId, { modo_pin_hash: hashPin(tenantId, pin.trim()) })
  if (!r.ok) return NextResponse.json({ ok: false, erro: 'Não consegui salvar o PIN.' }, { status: 500 })

  return NextResponse.json({ ok: true })
}
