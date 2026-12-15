import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  alertasNovoCrediario, hojeLoja, limiteCrediario, montarParcelasCrediario,
  saldoParcela, scorePagador, totalAReceber, type CrediarioResumo,
} from '../lib/crediario.ts'

const parcela = (over: Partial<CrediarioResumo['parcelas_crediario'][number]> = {}) => ({
  id: 'p1', numero: 1, valor: 100, valor_pago: 0,
  data_vencimento: '2026-12-10', pago: false, data_pagamento: null, ...over,
})
const crediario = (parcelas: CrediarioResumo['parcelas_crediario'], over: Partial<CrediarioResumo> = {}): CrediarioResumo => ({
  id: 'c1', cliente_id: 'cli1', valor_total: 300, valor_entrada: 0,
  num_parcelas: parcelas.length, status: 'aberto', parcelas_crediario: parcelas, ...over,
})

test('hojeLoja usa o fuso da loja, não UTC', () => {
  // 22h30 em São Paulo = 01h30 UTC do dia seguinte
  assert.equal(hojeLoja(new Date('2026-12-16T01:30:00Z')), '2026-12-15')
  assert.equal(hojeLoja(new Date('2026-12-15T15:00:00Z')), '2026-12-15')
})

test('parcelas: última absorve centavos e vencimento não pula fevereiro', () => {
  const ps = montarParcelasCrediario(100, 0, 3, '2027-01-31')
  assert.deepEqual(ps.map(p => p.valor), [33.33, 33.33, 33.34])
  assert.equal(ps.reduce((s, p) => s + p.valor, 0), 100)
  assert.deepEqual(ps.map(p => p.data_vencimento), ['2027-01-31', '2027-02-28', '2027-03-31'])
})

test('saldo da parcela depois de parcial não apaga o original', () => {
  assert.equal(saldoParcela(parcela({ valor: 100, valor_pago: 40 })), 60)
  assert.equal(saldoParcela(parcela({ valor: 100, valor_pago: 100, pago: true })), 0)
  // registro antigo sem valor_pago
  assert.equal(saldoParcela(parcela({ valor_pago: null, pago: true })), 0)
  assert.equal(saldoParcela(parcela({ valor_pago: null, valor: 60 })), 60)
})

test('a receber certo depois de pagamento parcial', () => {
  const cr = crediario([
    parcela({ id: 'a', numero: 1, valor: 100, valor_pago: 100, pago: true, data_pagamento: '2026-12-10' }),
    parcela({ id: 'b', numero: 2, valor: 100, valor_pago: 40 }),
    parcela({ id: 'c', numero: 3, valor: 100, valor_pago: 0 }),
  ])
  assert.equal(totalAReceber([cr]), 160)
})

test('score: sem histórico, ótimo pagador e atrasado agora', () => {
  const sem = scorePagador([], '2026-12-15')
  assert.equal(sem.score, null)
  assert.equal(sem.classificacao, 'sem_historico')

  const otimo = scorePagador([crediario([
    parcela({ id: 'a', valor_pago: 100, pago: true, data_pagamento: '2026-12-09' }),
    parcela({ id: 'b', numero: 2, valor_pago: 100, pago: true, data_pagamento: '2026-12-10' }),
  ], { status: 'quitado', valor_total: 200 })], '2026-12-15')
  assert.equal(otimo.score, 100)
  assert.equal(otimo.classificacao, 'otimo')
  assert.equal(otimo.crediariosQuitados, 1)

  const atrasado = scorePagador([crediario([
    parcela({ data_vencimento: '2026-09-15' }),
  ])], '2026-12-15')
  assert.ok(atrasado.score !== null && atrasado.score <= 55)
  assert.equal(atrasado.parcelasAtrasadas, 1)
  assert.equal(atrasado.maiorAtrasoAtualDias, 91)
})

test('limite: manual manda, histórico ajusta, inicial é baixo', () => {
  const sem = scorePagador([], '2026-12-15')
  assert.equal(limiteCrediario(sem).limiteSugerido, 300)
  assert.equal(limiteCrediario(sem, 1000).limiteSugerido, 1000)
  assert.equal(limiteCrediario(sem, 1000).origem, 'manual')

  const bom = scorePagador([crediario([
    parcela({ valor: 400, valor_pago: 400, pago: true, data_pagamento: '2026-12-10' }),
  ], { status: 'quitado', valor_total: 400 })], '2026-12-15')
  const lim = limiteCrediario(bom)
  assert.equal(lim.origem, 'historico')
  assert.equal(lim.limiteSugerido, 600) // maior quitado 400 × 1,5 (score alto)
  assert.equal(lim.disponivel, 600)
})

test('alertas: atrasado e acima do limite avisam, sem travar', () => {
  const atrasado = scorePagador([crediario([
    parcela({ data_vencimento: '2026-11-15' }),
  ])], '2026-12-15')
  const lim = limiteCrediario(atrasado)
  const alertas = alertasNovoCrediario(atrasado, lim, 500)
  assert.ok(alertas.some(a => a.nivel === 'perigo' && a.texto.includes('atrasado')))
  assert.ok(alertas.some(a => a.texto.includes('limite')))
})
