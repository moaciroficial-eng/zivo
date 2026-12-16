/* Cliente mínimo do Mercado Pago (assinaturas/preapproval) + validação
   da assinatura do webhook. SÓ servidor — importa node:crypto.
   Nenhuma chave aqui: tudo vem de env (MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET),
   configuradas pelo Moacir na Vercel; nunca em código/chat. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { PreapprovalMp } from './assinatura'

const API = 'https://api.mercadopago.com'

export class ErroMp extends Error {
  status: number
  constructor(status: number, mensagem: string) {
    super(mensagem)
    this.status = status
  }
}

async function mpFetch(caminho: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const token = process.env.MP_ACCESS_TOKEN?.trim()
  if (!token) throw new ErroMp(503, 'MP_ACCESS_TOKEN não configurado')
  const res = await fetch(`${API}${caminho}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
    cache: 'no-store',
  })
  const corpo = await res.json().catch(() => ({})) as Record<string, unknown>
  if (!res.ok) {
    /* Não vaza corpo do MP pro cliente; quem chama registra e responde genérico. */
    throw new ErroMp(res.status, `Mercado Pago respondeu ${res.status} em ${caminho}`)
  }
  return corpo
}

export function normalizarPreapproval(d: Record<string, unknown>): PreapprovalMp {
  const auto = (d.auto_recurring ?? {}) as Record<string, unknown>
  return {
    id: String(d.id ?? ''),
    status: String(d.status ?? ''),
    externalReference: (d.external_reference as string) ?? null,
    valor: typeof auto.transaction_amount === 'number' ? auto.transaction_amount : null,
    moeda: (auto.currency_id as string) ?? null,
    proximoVencimento: (d.next_payment_date as string) ?? null,
  }
}

export async function buscarPreapproval(id: string): Promise<PreapprovalMp & { initPoint: string | null }> {
  const d = await mpFetch(`/preapproval/${encodeURIComponent(id)}`)
  return { ...normalizarPreapproval(d), initPoint: (d.init_point as string) ?? null }
}

export async function criarPreapproval(entrada: {
  reason: string
  externalReference: string
  payerEmail: string
  backUrl: string
  valor: number
  diasTrial: number
}): Promise<{ id: string; initPoint: string }> {
  const autoRecurring: Record<string, unknown> = {
    frequency: 1,
    frequency_type: 'months',
    transaction_amount: entrada.valor,
    currency_id: 'BRL',
  }
  /* Assinar durante o trial não cobra já: o MP agenda a 1ª cobrança pro
     fim do trial (free_trial). Sem trial restante, cobra na autorização. */
  if (entrada.diasTrial > 0) {
    autoRecurring.free_trial = { frequency: entrada.diasTrial, frequency_type: 'days' }
  }
  const d = await mpFetch('/preapproval', {
    method: 'POST',
    body: JSON.stringify({
      reason: entrada.reason,
      external_reference: entrada.externalReference,
      payer_email: entrada.payerEmail,
      back_url: entrada.backUrl,
      auto_recurring: autoRecurring,
      status: 'pending',
    }),
  })
  const initPoint = (d.init_point as string) ?? ''
  if (!d.id || !initPoint) throw new ErroMp(502, 'Mercado Pago não devolveu o checkout')
  return { id: String(d.id), initPoint }
}

/* Troca de plano na MESMA assinatura (upgrade/downgrade): muda o valor das
   próximas cobranças. Nunca cria um segundo preapproval cobrando junto. */
export async function atualizarValorPreapproval(id: string, valor: number, reason: string): Promise<void> {
  await mpFetch(`/preapproval/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({
      reason,
      auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: valor, currency_id: 'BRL' },
    }),
  })
}

export async function cancelarPreapproval(id: string): Promise<void> {
  await mpFetch(`/preapproval/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ status: 'cancelled' }),
  })
}

/* Cobrança recorrente (subscription_authorized_payment): descobre a qual
   assinatura ela pertence pra reconciliar pelo preapproval. */
export async function buscarPagamentoAutorizado(id: string): Promise<{ preapprovalId: string | null }> {
  const d = await mpFetch(`/authorized_payments/${encodeURIComponent(id)}`)
  return { preapprovalId: d.preapproval_id ? String(d.preapproval_id) : null }
}

/* Validação oficial do webhook do MP:
   manifest = "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
   (par ausente sai do manifest; data.id em minúsculas)
   v1 = HMAC-SHA256(secret, manifest) em hex, comparação em tempo constante.
   Sem segredo configurado ou header incompleto = inválido (fail-closed). */
export function validarAssinaturaWebhook(entrada: {
  xSignature: string | null | undefined
  xRequestId: string | null | undefined
  dataId: string | null | undefined
  segredo: string | null | undefined
}): boolean {
  const segredo = (entrada.segredo ?? '').trim()
  const header = (entrada.xSignature ?? '').trim()
  if (!segredo || !header) return false

  const partes = new Map<string, string>()
  for (const trecho of header.split(',')) {
    const [chave, ...resto] = trecho.split('=')
    if (chave && resto.length) partes.set(chave.trim(), resto.join('=').trim())
  }
  const ts = partes.get('ts')
  const v1 = partes.get('v1')
  if (!ts || !v1) return false

  let manifest = ''
  const dataId = (entrada.dataId ?? '').trim().toLowerCase()
  const requestId = (entrada.xRequestId ?? '').trim()
  if (dataId) manifest += `id:${dataId};`
  if (requestId) manifest += `request-id:${requestId};`
  manifest += `ts:${ts};`

  const esperado = createHmac('sha256', segredo).update(manifest).digest('hex')
  const a = Buffer.from(esperado)
  const b = Buffer.from(v1.toLowerCase())
  return a.length === b.length && timingSafeEqual(a, b)
}
