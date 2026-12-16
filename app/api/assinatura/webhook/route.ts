import { NextRequest, NextResponse } from 'next/server'
import { lerReferenciaExterna } from '@/lib/assinatura'
import { adminSupabase, lerAssinatura, reconciliarPreapproval, registrarEventoGateway } from '@/lib/assinatura-servidor'
import { ErroMp, buscarPagamentoAutorizado, buscarPreapproval, validarAssinaturaWebhook } from '@/lib/mercadopago'
import { logErro } from '@/lib/log-erro'

/* Webhook do Mercado Pago (assinaturas).
   Correções em relação ao anterior:
   - valida x-signature (HMAC) — sem segredo configurado, fail-closed 503
     (o MP reenvia; nada é aceito no escuro);
   - aceita os tipos reais: subscription_preapproval (e o legado preapproval)
     e subscription_authorized_payment (cobrança do mês);
   - nunca confia no corpo: busca o preapproval na API do MP e decide por
     decidirWebhook (valor/plano conferidos, evento de assinatura antiga
     ignorado, duplicado idempotente + registrado em assinatura_eventos);
   - erro interno responde 5xx pro MP reenviar (antes era 200 sempre e a
     atualização se perdia). */
export async function POST(request: NextRequest) {
  const segredo = process.env.MP_WEBHOOK_SECRET
  if (!process.env.MP_ACCESS_TOKEN?.trim() || !segredo?.trim()) {
    return NextResponse.json({ ok: false, erro: 'webhook não configurado' }, { status: 503 })
  }

  let body: Record<string, unknown> = {}
  try { body = await request.json() } catch { /* MP também manda por query */ }
  const tipo = String(body.type ?? request.nextUrl.searchParams.get('type') ?? '')
  const dataIdQuery = request.nextUrl.searchParams.get('data.id')
  const dataId = String((body.data as { id?: string | number } | undefined)?.id ?? dataIdQuery ?? '')
  const requestId = request.headers.get('x-request-id')

  /* A assinatura cobre o data.id da QUERY; se ele não veio, usa o do corpo. */
  const assinaturaOk = validarAssinaturaWebhook({
    xSignature: request.headers.get('x-signature'),
    xRequestId: requestId,
    dataId: dataIdQuery ?? dataId,
    segredo,
  })
  if (!assinaturaOk) {
    await logErro('assinatura/webhook', new Error('x-signature inválida'), { tipo })
    return NextResponse.json({ ok: false, erro: 'assinatura inválida' }, { status: 401 })
  }
  if (!dataId) return NextResponse.json({ ok: true, ignorado: 'sem_data_id' })

  const admin = adminSupabase()
  try {
    let preapprovalId: string | null = null
    if (tipo === 'subscription_preapproval' || tipo === 'preapproval') {
      preapprovalId = dataId
    } else if (tipo === 'subscription_authorized_payment') {
      const pagamento = await buscarPagamentoAutorizado(dataId)
      preapprovalId = pagamento.preapprovalId
      if (!preapprovalId) return NextResponse.json({ ok: true, ignorado: 'pagamento_sem_assinatura' })
    } else {
      /* payment e outros tópicos: a reconciliação vem pelo
         subscription_authorized_payment; aqui só confirma o recebimento. */
      return NextResponse.json({ ok: true, ignorado: `tipo:${tipo || 'desconhecido'}` })
    }

    const mp = await buscarPreapproval(preapprovalId)
    const ref = lerReferenciaExterna(mp.externalReference)
    if (!ref) return NextResponse.json({ ok: true, ignorado: 'sem_referencia' })

    const atual = await lerAssinatura(admin, ref.userId)
    if (!atual) return NextResponse.json({ ok: true, ignorado: 'loja_desconhecida' })

    const resultado = await reconciliarPreapproval(admin, atual, mp)
    const eventoId = String(body.id ?? requestId ?? `${tipo}:${dataId}:${mp.status}`)
    await registrarEventoGateway(admin, { eventoId, tipo, userId: ref.userId, resultado })
    return NextResponse.json({ ok: true, resultado })
  } catch (err) {
    await logErro('assinatura/webhook', err, { tipo })
    /* 5xx = MP reenvia. 404 no MP (recurso sumiu) não adianta reenviar. */
    const status = err instanceof ErroMp && err.status === 404 ? 200 : 502
    return NextResponse.json({ ok: status === 200, erro: 'falha ao processar' }, { status })
  }
}
