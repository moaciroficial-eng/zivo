import { NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { cobrancaConfigurada, registrarEventoAssinatura } from '@/lib/assinatura'
import { logErro } from '@/lib/log-erro'

/* Cancela a assinatura: cancela o preapproval no Mercado Pago (se
   houver) e marca cancelada. Acesso continua até o fim do período
   já pago (avaliarAcesso); depois bloqueia. Só dono/admin. */
export async function POST() {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  if (!ctx.pode('assinatura.gerenciar')) {
    return NextResponse.json({ ok: false, erro: 'Só dono/administrador gerencia a assinatura.' }, { status: 403 })
  }
  if (ctx.isento) {
    return NextResponse.json({ ok: false, erro: 'Loja fundadora não tem assinatura pra cancelar.' }, { status: 400 })
  }
  const admin = adminClient()
  const { data: ass } = await admin.from('assinaturas')
    .select('status, gateway, gateway_sub_id, proximo_vencimento')
    .eq('user_id', ctx.tenantId).maybeSingle()
  if (!ass || ass.status === 'cancelada') {
    return NextResponse.json({ ok: false, erro: 'Nenhuma assinatura ativa pra cancelar.' }, { status: 400 })
  }

  if (cobrancaConfigurada() && ass.gateway_sub_id) {
    try {
      const res = await fetch(`https://api.mercadopago.com/preapproval/${ass.gateway_sub_id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      })
      if (!res.ok) {
        await logErro('assinatura/cancelar', new Error(`MP cancelamento ${res.status}`), {}, ctx.tenantId)
        return NextResponse.json({ ok: false, erro: 'O Mercado Pago não confirmou o cancelamento. Tente de novo.' }, { status: 502 })
      }
    } catch (err) {
      await logErro('assinatura/cancelar', err, {}, ctx.tenantId)
      return NextResponse.json({ ok: false, erro: 'Erro ao falar com o Mercado Pago.' }, { status: 502 })
    }
  }

  const agora = new Date().toISOString()
  const { error } = await admin.from('assinaturas')
    .update({ status: 'cancelada', cancelada_em: agora, atualizado_em: agora })
    .eq('user_id', ctx.tenantId)
  if (error) {
    // pré-migration (sem cancelada_em): grava o essencial
    const { error: erro2 } = await admin.from('assinaturas')
      .update({ status: 'cancelada', atualizado_em: agora }).eq('user_id', ctx.tenantId)
    if (erro2) return NextResponse.json({ ok: false, erro: 'Não consegui cancelar.' }, { status: 500 })
  }
  await registrarEventoAssinatura(admin, ctx.tenantId, 'cancelada_pelo_dono', { por: ctx.user.id })
  return NextResponse.json({
    ok: true,
    acessoAte: ass.proximo_vencimento ?? null,
    mensagem: ass.proximo_vencimento
      ? 'Assinatura cancelada. Você usa até o fim do período já pago.'
      : 'Assinatura cancelada.',
  })
}
