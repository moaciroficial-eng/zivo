import { test } from 'node:test'
import assert from 'node:assert/strict'
import { iniciaisContato, indiceCorAvatar } from '../lib/avatar-contato.ts'
import { comprouNaJanela, JANELA_ATRIBUICAO_DIAS } from '../lib/funil-qualificacao.ts'

test('iniciais: primeiro e último nome, maiúsculas', () => {
  assert.equal(iniciaisContato('Maria Clara Souza'), 'MS')
  assert.equal(iniciaisContato('joão'), 'J')
  assert.equal(iniciaisContato('  Ana   Paula  '), 'AP')
})

test('iniciais: telefone/símbolo não vira inicial', () => {
  assert.equal(iniciaisContato('(62) 99999-9999'), '?')
  assert.equal(iniciaisContato(''), '?')
  assert.equal(iniciaisContato(null), '?')
  assert.equal(iniciaisContato(undefined), '?')
})

test('cor do avatar: mesmo seed, mesma cor; dentro da paleta', () => {
  assert.equal(indiceCorAvatar('5562999999999'), indiceCorAvatar('5562999999999'))
  for (const seed of ['a', '5562', 'contato-123', '']) {
    const i = indiceCorAvatar(seed, 8)
    assert.ok(i >= 0 && i < 8)
  }
})

test('funil: venda dentro da janela de atribuição conta', () => {
  assert.equal(JANELA_ATRIBUICAO_DIAS, 30)
  assert.equal(comprouNaJanela('2026-12-01T15:00:00-03:00', ['2026-12-01']), true)
  assert.equal(comprouNaJanela('2026-12-01T15:00:00-03:00', ['2026-12-31']), true)
})

test('funil: venda antes ou muito depois não conta', () => {
  assert.equal(comprouNaJanela('2026-12-01T15:00:00-03:00', ['2026-11-30']), false)
  assert.equal(comprouNaJanela('2026-12-01T15:00:00-03:00', ['2027-01-01']), false)
  assert.equal(comprouNaJanela('2026-12-01T15:00:00-03:00', []), false)
  assert.equal(comprouNaJanela('2026-12-01T15:00:00-03:00', ['data-invalida']), false)
})
