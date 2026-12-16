import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  PLANOS, cobrancaConfigurada, decidirWebhook, diasTrialRestantes, emailIsento,
  lerReferenciaExterna, precoPlano, referenciaExterna, resumoAssinatura,
  type Assinatura,
} from '../lib/assinatura.ts'
import { validarAssinaturaWebhook } from '../lib/mercadopago.ts'

/* Cobrança da assinatura (setor 1). Prova com MP/banco de teste é manual
   (docs/cobranca-assinatura.md); aqui travamos as regras puras e os padrões
   de código que já quebraram uma vez. */

const ler = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const AGORA = new Date('2026-12-16T12:00:00Z').getTime()
const dia = 86400000
const iso = (ms: number) => new Date(ms).toISOString()

function linha(extra: Partial<Assinatura> = {}): Assinatura {
  return {
    user_id: 'user-1', plano: null, status: 'trial',
    trial_ate: iso(AGORA + 10 * dia), gateway: null, gateway_sub_id: null,
    proximo_vencimento: null, plano_pendente: null, checkout_sub_id: null,
    acesso_ate: null, cancelada_em: null, isento: false, ...extra,
  }
}
const mp = (extra: Record<string, unknown> = {}) => ({
  id: 'sub-1', status: 'authorized', externalReference: 'user-1_pro',
  valor: 249, moeda: 'BRL', proximoVencimento: iso(AGORA + 30 * dia), ...extra,
})

test('preços novos 149/249, fonte única e configuráveis por env', () => {
  assert.equal(PLANOS.essencial.preco, 149)
  assert.equal(PLANOS.pro.preco, 249)
  assert.equal(precoPlano('pro', { NEXT_PUBLIC_PLANO_PRO_PRECO: '279' }), 279)
  assert.equal(precoPlano('pro', { NEXT_PUBLIC_PLANO_PRO_PRECO: 'lixo' }), 249)
  assert.equal(precoPlano('essencial', { NEXT_PUBLIC_PLANO_ESSENCIAL_PRECO: '-5' }), 149)
  const landing = ler('app/page.tsx')
  assert.ok(landing.includes("from '@/lib/assinatura'"), 'landing sem fonte única de preço')
  assert.ok(!landing.includes("'97'") && !landing.includes("'197'"), 'preço antigo voltou na landing')
})

test('ativação só com pagamento autorizado, valor e plano conferidos', () => {
  const d = decidirWebhook(linha({ plano_pendente: 'pro', checkout_sub_id: 'sub-1' }), mp(), { agora: AGORA })
  assert.equal(d.acao, 'atualizar')
  if (d.acao === 'atualizar') {
    assert.equal(d.patch.status, 'ativa')
    assert.equal(d.patch.plano, 'pro')
    assert.equal(d.patch.checkout_sub_id, null)
  }
  /* Valor divergente não ativa. */
  assert.deepEqual(
    decidirWebhook(linha(), mp({ valor: 1 }), { agora: AGORA }),
    { acao: 'ignorar', motivo: 'valor_divergente' },
  )
  /* Referência de outra loja não ativa. */
  assert.equal(decidirWebhook(linha(), mp({ externalReference: 'outra-loja_pro' }), { agora: AGORA }).acao, 'ignorar')
  /* Preço legado de quem já pagava continua válido. */
  const legado = decidirWebhook(linha(), mp({ externalReference: 'user-1_essencial', valor: 97 }), { agora: AGORA })
  assert.equal(legado.acao, 'atualizar')
})

test('checkout pendente/abandonado não muda plano nem status vigente', () => {
  const d = decidirWebhook(linha(), mp({ status: 'pending' }), { agora: AGORA })
  assert.equal(d.acao, 'atualizar')
  if (d.acao === 'atualizar') {
    assert.equal(d.patch.plano_pendente, 'pro')
    assert.ok(!('status' in d.patch) && !('plano' in d.patch), 'pendente mexeu no vigente')
  }
  /* Checkout cancelado sem pagar: limpa pendente, trial continua. */
  const c = decidirWebhook(
    linha({ plano_pendente: 'pro', checkout_sub_id: 'sub-1' }),
    mp({ status: 'cancelled' }), { agora: AGORA },
  )
  assert.equal(c.acao, 'atualizar')
  if (c.acao === 'atualizar') assert.ok(!('status' in c.patch))
  /* A rota de criar não grava plano antes do pagamento nem sem gateway. */
  const criar = ler('app/api/assinatura/criar/route.ts')
  assert.ok(criar.indexOf('if (!cobrancaConfigurada())') < criar.indexOf('await garantirAssinatura'), 'criar grava antes de conferir gateway')
  assert.ok(!criar.includes("update({ plano,"), 'criar voltou a gravar plano antes de pagar')
})

test('evento de assinatura antiga não regride a atual; duplicado é idempotente', () => {
  const ativa = linha({ status: 'ativa', plano: 'pro', gateway_sub_id: 'sub-nova', proximo_vencimento: iso(AGORA + 20 * dia) })
  for (const status of ['cancelled', 'paused', 'pending']) {
    const d = decidirWebhook(ativa, mp({ id: 'sub-antiga', status }), { agora: AGORA })
    assert.equal(d.acao, 'ignorar', `${status} de assinatura antiga deveria ignorar`)
  }
  const uma = decidirWebhook(linha({ plano_pendente: 'pro', checkout_sub_id: 'sub-1' }), mp(), { agora: AGORA })
  const depois = linha({ status: 'ativa', plano: 'pro', gateway_sub_id: 'sub-1', proximo_vencimento: iso(AGORA + 30 * dia) })
  const duas = decidirWebhook(depois, mp(), { agora: AGORA })
  assert.equal(uma.acao, 'atualizar')
  assert.equal(duas.acao, 'atualizar')
  if (duas.acao === 'atualizar') assert.equal(duas.patch.status, 'ativa')
})

test('inadimplência tem graça e cancelamento mantém acesso até o fim pago', () => {
  const ativa = linha({ status: 'ativa', plano: 'essencial', gateway_sub_id: 'sub-1', proximo_vencimento: iso(AGORA) })
  const pausa = decidirWebhook(ativa, mp({ status: 'paused', externalReference: 'user-1_essencial', valor: 149, proximoVencimento: iso(AGORA) }), { agora: AGORA })
  assert.equal(pausa.acao, 'atualizar')
  if (pausa.acao === 'atualizar') {
    assert.equal(pausa.patch.status, 'inadimplente')
    assert.equal(pausa.patch.acesso_ate, iso(AGORA + 3 * dia))
    const resumo = resumoAssinatura({ ...ativa, ...pausa.patch } as Assinatura, { agora: AGORA, env: { BILLING_ENFORCE: '1' } })
    assert.equal(resumo.estado, 'inadimplente_graca')
    assert.equal(resumo.ativo, true)
    assert.equal(resumo.bloqueado, false)
  }
  const cancela = decidirWebhook(ativa, mp({ status: 'cancelled', externalReference: 'user-1_essencial', valor: 149, proximoVencimento: iso(AGORA + 12 * dia) }), { agora: AGORA })
  assert.equal(cancela.acao, 'atualizar')
  if (cancela.acao === 'atualizar') {
    assert.equal(cancela.patch.acesso_ate, iso(AGORA + 12 * dia))
    const dentro = resumoAssinatura({ ...ativa, ...cancela.patch } as Assinatura, { agora: AGORA, env: { BILLING_ENFORCE: '1' } })
    assert.equal(dentro.estado, 'cancelada_acesso')
    assert.equal(dentro.ativo, true)
    const depois = resumoAssinatura({ ...ativa, ...cancela.patch } as Assinatura, { agora: AGORA + 13 * dia, env: { BILLING_ENFORCE: '1' } })
    assert.equal(depois.ativo, false)
    assert.equal(depois.bloqueado, true)
  }
})

test('estados honestos: sem linha não é trial infinito; trial vencido bloqueia só com enforce', () => {
  const semLinha = resumoAssinatura(null, { agora: AGORA, env: { BILLING_ENFORCE: '1' } })
  assert.equal(semLinha.estado, 'sem_assinatura')
  assert.equal(semLinha.ativo, false)
  assert.equal(semLinha.bloqueado, true)
  const vencido = linha({ trial_ate: iso(AGORA - dia) })
  assert.equal(resumoAssinatura(vencido, { agora: AGORA, env: {} }).bloqueado, false)
  assert.equal(resumoAssinatura(vencido, { agora: AGORA, env: { BILLING_ENFORCE: '1' } }).bloqueado, true)
  /* Fundador/Moca.us nunca bloqueia. */
  assert.equal(resumoAssinatura(vencido, { agora: AGORA, email: 'dono@loja.com', env: { BILLING_ENFORCE: '1', BILLING_FOUNDER_EMAILS: 'outro@x.com, Dono@Loja.com' } }).estado, 'isento')
  assert.equal(resumoAssinatura({ ...vencido, isento: true }, { agora: AGORA, env: { BILLING_ENFORCE: '1' } }).bloqueado, false)
  assert.equal(emailIsento('a@b.com', { BILLING_FOUNDER_EMAILS: '' }), false)
})

test('trial: assinar durante o teste agenda cobrança pro fim dele', () => {
  assert.equal(diasTrialRestantes(linha(), AGORA), 10)
  assert.equal(diasTrialRestantes(linha({ trial_ate: iso(AGORA - dia) }), AGORA), 0)
  assert.equal(diasTrialRestantes(linha({ status: 'ativa' }), AGORA), 0)
  assert.ok(ler('lib/mercadopago.ts').includes('free_trial'), 'checkout sem free_trial')
})

test('referência externa sem caractere proibido e legado legível', () => {
  assert.equal(referenciaExterna('abc-123', 'pro'), 'abc-123_pro')
  assert.deepEqual(lerReferenciaExterna('abc-123_pro'), { userId: 'abc-123', plano: 'pro' })
  assert.deepEqual(lerReferenciaExterna('abc-123'), { userId: 'abc-123', plano: null })
  assert.equal(lerReferenciaExterna(''), null)
})

test('webhook: assinatura HMAC do MP, fail-closed sem segredo', () => {
  const segredo = 'segredo-de-teste'
  const manifest = 'id:sub-1;request-id:req-1;ts:1700000000;'
  const v1 = createHmac('sha256', segredo).update(manifest).digest('hex')
  const base = { xSignature: `ts=1700000000,v1=${v1}`, xRequestId: 'req-1', dataId: 'SUB-1', segredo }
  assert.equal(validarAssinaturaWebhook(base), true)
  assert.equal(validarAssinaturaWebhook({ ...base, dataId: 'sub-2' }), false)
  assert.equal(validarAssinaturaWebhook({ ...base, segredo: '' }), false)
  assert.equal(validarAssinaturaWebhook({ ...base, xSignature: null }), false)
  assert.equal(validarAssinaturaWebhook({ ...base, xSignature: 'ts=1700000000,v1=00' }), false)

  const rota = ler('app/api/assinatura/webhook/route.ts')
  assert.ok(rota.includes('validarAssinaturaWebhook'), 'webhook sem validação de assinatura')
  assert.ok(rota.includes('subscription_preapproval'), 'webhook sem o tipo real do MP')
  assert.ok(rota.includes('subscription_authorized_payment'), 'webhook ignora cobrança do mês')
  assert.ok(rota.includes('? 200 : 502'), 'webhook voltou a responder 200 sempre')
  assert.equal(cobrancaConfigurada({ MP_ACCESS_TOKEN: 'x' }), false, 'cobrança sem segredo do webhook')
  assert.equal(cobrancaConfigurada({ MP_ACCESS_TOKEN: 'x', MP_WEBHOOK_SECRET: 'y' }), true)
})

test('cancelar existe, troca de plano não duplica e autoativação fecha na migration', () => {
  const cancelar = ler('app/api/assinatura/cancelar/route.ts')
  assert.ok(cancelar.includes('cancelarPreapproval'), 'cancelar não chama o MP')
  assert.ok(cancelar.indexOf('cancelarPreapproval') < cancelar.indexOf("status: 'cancelada'"), 'cancelar grava antes do MP')
  const criar = ler('app/api/assinatura/criar/route.ts')
  assert.ok(criar.includes('atualizarValorPreapproval'), 'upgrade criaria segunda assinatura')
  const sql = ler('supabase/migrations/20261216000005_cobranca_assinatura.sql')
  assert.ok(sql.includes('drop policy if exists "assinatura own update"'), 'policy de autoativação continua')
  assert.ok(sql.includes('drop policy if exists "assinatura own insert"'), 'insert do dono continua')
  assert.ok(sql.includes('assinatura_eventos'), 'sem tabela de eventos/idempotência')
  const proxy = ler('proxy.ts')
  assert.ok(proxy.includes('assinaturaBloqueada'), 'proxy sem bloqueio gracioso')
  assert.ok(proxy.includes("!path.startsWith('/assinatura')"), 'proxy bloquearia a própria tela de regularizar')
})
