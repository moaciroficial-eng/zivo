import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import {
  PLANOS, cobrancaConfigurada, diasTrialRestantes, garantirAssinatura,
  precoPlano, referenciaExterna, resumoAssinatura, type PlanoId,
} from '@/lib/assinatura'
import { adminSupabase, atualizarAssinatura, lerAssinatura, reconciliarPreapproval } from '@/lib/assinatura-servidor'
import { ErroMp, atualizarValorPreapproval, buscarPreapproval, cancelarPreapproval, criarPreapproval } from '@/lib/mercadopago'
import { logErro } from '@/lib/log-erro'

/* Assinar / trocar de plano.
   - Nada é gravado como "plano vigente" antes do MP confirmar: checkout
     pendente fica em plano_pendente/checkout_sub_id.
   - Já ativa em outro plano = troca o valor na MESMA assinatura do MP
     (upgrade/downgrade sem cobrança dupla); plano local só muda depois
     que o MP aceita.
   - Clique duplo reaproveita o checkout pendente do mesmo plano.
   - Durante o trial, free_trial no MP: não cobra antes do trial acabar.
   - Sem MP_ACCESS_TOKEN + MP_WEBHOOK_SECRET: responde "em breve" e NÃO
     grava nada. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })

  let plano: PlanoId
  try { plano = (await request.json()).plano } catch { return new NextResponse('Invalid JSON', { status: 400 }) }
  if (plano !== 'essencial' && plano !== 'pro') {
    return NextResponse.json({ ok: false, erro: 'Plano inválido.' }, { status: 400 })
  }
  if (!user.email) {
    return NextResponse.json({ ok: false, erro: 'Sua conta precisa de um e-mail pra assinar.' }, { status: 400 })
  }
  if (!cobrancaConfigurada()) {
    return NextResponse.json({ ok: false, erro: 'A cobrança ainda não está ativa (estamos finalizando). Em breve!' })
  }

  const admin = adminSupabase()
  try {
    let atual = await garantirAssinatura(admin, user.id)
    const resumo = resumoAssinatura(atual, { email: user.email })
    if (resumo.estado === 'isento') {
      return NextResponse.json({ ok: false, erro: 'Sua loja é isenta — não precisa assinar.' })
    }

    /* Reconcilia o que já existe no MP antes de criar qualquer coisa
       (webhook pode ter atrasado/falhado). */
    const idConhecido = atual.checkout_sub_id ?? atual.gateway_sub_id
    if (idConhecido) {
      try {
        const mp = await buscarPreapproval(idConhecido)
        await reconciliarPreapproval(admin, atual, mp)
        atual = (await lerAssinatura(admin, user.id)) ?? atual
        if (mp.status === 'pending' && atual.plano_pendente === plano && mp.initPoint) {
          return NextResponse.json({ ok: true, url: mp.initPoint, reaproveitado: true })
        }
        if (mp.status === 'pending' && atual.plano_pendente && atual.plano_pendente !== plano) {
          await cancelarPreapproval(mp.id).catch(() => { /* segue e cria o novo */ })
          await atualizarAssinatura(admin, user.id, { plano_pendente: null, checkout_sub_id: null })
          atual = (await lerAssinatura(admin, user.id)) ?? atual
        }
      } catch (err) {
        if (err instanceof ErroMp && err.status === 404) {
          await atualizarAssinatura(admin, user.id, { plano_pendente: null, checkout_sub_id: null })
          atual = (await lerAssinatura(admin, user.id)) ?? atual
        } else {
          throw err
        }
      }
    }

    if (atual.status === 'ativa' && atual.gateway_sub_id) {
      if (atual.plano === plano) {
        return NextResponse.json({ ok: false, erro: `Você já está no plano ${PLANOS[plano].nome}.` })
      }
      await atualizarValorPreapproval(atual.gateway_sub_id, precoPlano(plano), `Terny — plano ${PLANOS[plano].nome}`)
      await atualizarAssinatura(admin, user.id, { plano, plano_pendente: null, checkout_sub_id: null })
      return NextResponse.json({
        ok: true, atualizado: true,
        mensagem: `Plano trocado pra ${PLANOS[plano].nome}. O valor novo vale a partir da próxima cobrança.`,
      })
    }

    const base = (process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin).replace(/\/$/, '')
    const checkout = await criarPreapproval({
      reason: `Terny — plano ${PLANOS[plano].nome}`,
      externalReference: referenciaExterna(user.id, plano),
      payerEmail: user.email,
      backUrl: `${base}/assinatura?ok=1`,
      valor: precoPlano(plano),
      diasTrial: diasTrialRestantes(atual),
    })
    /* Só o pendente é gravado. Status/plano vigentes NÃO mudam aqui. */
    await atualizarAssinatura(admin, user.id, {
      gateway: 'mercadopago', plano_pendente: plano, checkout_sub_id: checkout.id,
    })
    return NextResponse.json({ ok: true, url: checkout.initPoint })
  } catch (err) {
    await logErro('assinatura/criar', err, { plano }, user.id)
    return NextResponse.json({ ok: false, erro: 'Não consegui iniciar a assinatura. Tente de novo.' }, { status: 502 })
  }
}
