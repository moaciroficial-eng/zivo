import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  alertasNovoCrediario, classificarUrgencia, hojeLoja, limiteCrediario,
  montarParcelasCrediario, saldoParcela, scorePagador, telefoneWhatsApp,
  textoReciboCrediario, totalAReceber, type CrediarioResumo,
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

test('urgência: atrasado manda, hoje, semana, depois e quitado', () => {
  const hoje = '2026-12-15'
  const atrasado = classificarUrgencia(crediario([
    parcela({ id: 'a', data_vencimento: '2026-12-20' }),
    parcela({ id: 'b', numero: 2, data_vencimento: '2026-11-15' }),
  ]), hoje)
  assert.equal(atrasado.urgencia, 'atrasado')
  assert.equal(atrasado.parcelasAtrasadas, 1)
  assert.equal(atrasado.valorAtrasado, 100)
  assert.equal(atrasado.proximaParcela?.id, 'b')

  assert.equal(classificarUrgencia(crediario([parcela({ data_vencimento: hoje })]), hoje).urgencia, 'hoje')
  assert.equal(classificarUrgencia(crediario([parcela({ data_vencimento: '2026-12-22' })]), hoje).urgencia, 'semana')
  assert.equal(classificarUrgencia(crediario([parcela({ data_vencimento: '2026-12-23' })]), hoje).urgencia, 'depois')
  assert.equal(classificarUrgencia(crediario([
    parcela({ valor_pago: 100, pago: true, data_pagamento: '2026-12-10' }),
  ], { status: 'quitado' }), hoje).urgencia, 'quitado')
  // parcial atrasado conta só o saldo
  const parcial = classificarUrgencia(crediario([
    parcela({ valor: 100, valor_pago: 40, data_vencimento: '2026-12-01' }),
  ]), hoje)
  assert.equal(parcial.valorAtrasado, 60)
  assert.equal(parcial.saldo, 60)
})

test('recibo: parcial mostra o que falta, quitação encerra', () => {
  const parcial = textoReciboCrediario({
    nomeLoja: 'Moca.us', clienteNome: 'Maria Silva', valorRecebido: 100,
    forma: 'pix', dataPagamento: '2026-12-03', saldoRestante: 150,
    proximoVencimento: '2027-01-03',
  })
  assert.ok(parcial.includes('Maria'))
  assert.ok(parcial.includes('03/12/2026'))
  assert.ok(parcial.includes('150'))
  assert.ok(parcial.includes('03/01/2027'))

  const quitado = textoReciboCrediario({
    clienteNome: 'Maria Silva', valorRecebido: 150, forma: 'dinheiro',
    dataPagamento: '2026-12-15', saldoRestante: 0,
  })
  assert.ok(quitado.includes('quitado'))
})

test('telefone do WhatsApp normaliza com 55', () => {
  assert.equal(telefoneWhatsApp('(77) 99999-1234'), '5577999991234')
  assert.equal(telefoneWhatsApp('5577999991234'), '5577999991234')
  assert.equal(telefoneWhatsApp('123'), null)
  assert.equal(telefoneWhatsApp(null), null)
})
