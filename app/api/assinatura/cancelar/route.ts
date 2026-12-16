import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { garantirAssinatura, resumoAssinatura } from '@/lib/assinatura'
import { adminSupabase, atualizarAssinatura } from '@/lib/assinatura-servidor'
import { ErroMp, cancelarPreapproval } from '@/lib/mercadopago'
import { logErro } from '@/lib/log-erro'

/* Cancelar pelo app (antes só existia a promessa "cancele quando quiser").
   - Cancela no Mercado Pago primeiro; só grava local depois do MP aceitar.
   - Acesso continua até o fim do período já pago (acesso_ate).
   - Trial sem checkout: cancela o trial, acesso até o fim dele.
   - Já cancelada: idempotente, responde ok sem chamar o MP de novo.
   - Dados da loja não são apagados. */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })

  const admin = adminSupabase()
  try {
    const atual = await garantirAssinatura(admin, user.id)
    if (resumoAssinatura(atual, { email: user.email }).estado === 'isento') {
      return NextResponse.json({ ok: false, erro: 'Sua loja é isenta — não há assinatura pra cancelar.' })
    }
    if (atual.status === 'cancelada') {
      return NextResponse.json({ ok: true, mensagem: 'Sua assinatura já está cancelada.' })
    }

    const agora = new Date().toISOString()
    const idMp = atual.gateway_sub_id ?? atual.checkout_sub_id
    if (idMp) {
      if (!process.env.MP_ACCESS_TOKEN?.trim()) {
        return NextResponse.json({ ok: false, erro: 'A cobrança ainda não está ativa; nada pra cancelar no gateway.' })
      }
      try {
        await cancelarPreapproval(idMp)
      } catch (err) {
        /* 404 = assinatura já não existe no MP; segue o cancelamento local. */
        if (!(err instanceof ErroMp && err.status === 404)) throw err
      }
    }

    const fimPago = atual.proximo_vencimento ?? atual.acesso_ate
    const acessoAte = atual.status === 'trial'
      ? atual.trial_ate
      : (fimPago && new Date(fimPago).getTime() > Date.now() ? fimPago : agora)
    await atualizarAssinatura(admin, user.id, {
      status: 'cancelada', cancelada_em: agora, acesso_ate: acessoAte,
      plano_pendente: null, checkout_sub_id: null,
    })
    return NextResponse.json({
      ok: true,
      mensagem: acessoAte > agora
        ? 'Assinatura cancelada. Você continua usando até o fim do período já pago, e seus dados ficam guardados.'
        : 'Assinatura cancelada. Seus dados ficam guardados — é só assinar de novo quando quiser voltar.',
    })
  } catch (err) {
    await logErro('assinatura/cancelar', err, undefined, user.id)
    return NextResponse.json({ ok: false, erro: 'Não consegui cancelar agora. Tente de novo em instantes.' }, { status: 502 })
  }
}
