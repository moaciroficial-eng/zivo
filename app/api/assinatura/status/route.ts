import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { cobrancaConfigurada, garantirAssinatura, resumoAssinatura } from '@/lib/assinatura'
import { adminSupabase, lerAssinatura, reconciliarPreapproval } from '@/lib/assinatura-servidor'
import { buscarPreapproval } from '@/lib/mercadopago'
import { logErro } from '@/lib/log-erro'

/* Estado atual da assinatura do lojista logado, reconciliando com o MP
   quando há checkout/assinatura conhecida (webhook pode atrasar — a tela
   usa isto ao voltar do checkout). Só lê a própria loja. */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })

  const admin = adminSupabase()
  let atual = await garantirAssinatura(admin, user.id)
  const idConhecido = atual.checkout_sub_id ?? atual.gateway_sub_id
  if (idConhecido && cobrancaConfigurada()) {
    try {
      const mp = await buscarPreapproval(idConhecido)
      await reconciliarPreapproval(admin, atual, mp)
      atual = (await lerAssinatura(admin, user.id)) ?? atual
    } catch (err) {
      await logErro('assinatura/status', err, undefined, user.id)
    }
  }
  return NextResponse.json({
    ok: true,
    status: atual.status,
    plano: atual.plano,
    planoPendente: atual.plano_pendente ?? null,
    resumo: resumoAssinatura(atual, { email: user.email }),
  })
}
