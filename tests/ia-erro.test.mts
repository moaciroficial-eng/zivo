import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classificarErroIA, iaForaDoAr, mensagemErroIA } from '../lib/ia-erro.ts'

test('sem crédito vira mensagem em português, sem o erro cru', () => {
  const e = new Error('Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.')
  assert.equal(classificarErroIA(e), 'sem_credito')
  const m = mensagemErroIA(e)
  assert.match(m, /IA indisponível no momento \(sem crédito\)/)
  assert.doesNotMatch(m, /credit balance|Anthropic|Billing/)
  assert.equal(iaForaDoAr(e), true)
})

test('chave inválida / sem chave', () => {
  assert.equal(classificarErroIA(Object.assign(new Error('invalid x-api-key'), { status: 401 })), 'sem_chave')
  assert.match(mensagemErroIA(new Error('authentication_error')), /configuração da IA/)
})

test('limite e sobrecarga', () => {
  assert.equal(classificarErroIA(Object.assign(new Error('rate_limit_error'), { status: 429 })), 'limite')
  assert.equal(classificarErroIA(Object.assign(new Error('Overloaded'), { status: 529 })), 'indisponivel')
  assert.equal(classificarErroIA(new Error('Request timed out')), 'indisponivel')
})

test('erro desconhecido nunca vaza o texto original', () => {
  const e = new Error('detalhe interno qualquer sk-ant-segredo')
  assert.equal(classificarErroIA(e), 'outro')
  assert.equal(iaForaDoAr(e), false)
  assert.doesNotMatch(mensagemErroIA(e), /segredo|detalhe interno/)
  assert.match(mensagemErroIA(e), /IA indisponível no momento/)
})

test('valores estranhos não quebram', () => {
  for (const v of [null, undefined, 42, {}, 'credit balance']) {
    assert.equal(typeof mensagemErroIA(v), 'string')
  }
  assert.equal(classificarErroIA('credit balance'), 'sem_credito')
})
