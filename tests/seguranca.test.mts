import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  autorizadoPorSegredo,
  destinoSemLojaIdentificada,
  fallbackLojaOriginalLigado,
  mascararSegredo,
  preservarSegredoSalvo,
  segredoConfere,
} from '../lib/seguranca.ts'

test('debug: sem segredo configurado, ninguém entra pelo header', () => {
  assert.equal(autorizadoPorSegredo('Bearer qualquer', undefined), false)
  assert.equal(autorizadoPorSegredo('Bearer qualquer', ''), false)
  assert.equal(autorizadoPorSegredo(null, 'segredo'), false)
})

test('debug: bearer correto entra, errado ou sem prefixo não', () => {
  assert.equal(autorizadoPorSegredo('Bearer segredo-certo', 'segredo-certo'), true)
  assert.equal(autorizadoPorSegredo('Bearer segredo-errado', 'segredo-certo'), false)
  assert.equal(autorizadoPorSegredo('segredo-certo', 'segredo-certo'), false)
  assert.equal(segredoConfere('', ''), false)
})

test('token: máscara mostra só os últimos 4 e nunca o valor inteiro', () => {
  assert.equal(mascararSegredo('EAAB-token-bem-longo-1234'), '••••1234')
  assert.equal(mascararSegredo('abc'), '••••')
  assert.equal(mascararSegredo(''), null)
  assert.equal(mascararSegredo(null), null)
})

test('token: campo vazio ou máscara preserva o token salvo', () => {
  assert.equal(preservarSegredoSalvo(''), true)
  assert.equal(preservarSegredoSalvo('   '), true)
  assert.equal(preservarSegredoSalvo('••••1234'), true)
  assert.equal(preservarSegredoSalvo('token-novo-digitado'), false)
})

test('loja não identificada: bloqueia por padrão, fallback só explícito', () => {
  assert.equal(destinoSemLojaIdentificada(false), 'bloquear')
  assert.equal(destinoSemLojaIdentificada(true), 'fallback-explicito')
  assert.equal(fallbackLojaOriginalLigado({}), false)
  assert.equal(fallbackLojaOriginalLigado({ WHATSAPP_FALLBACK_LOJA_ORIGINAL: '0' }), false)
  assert.equal(fallbackLojaOriginalLigado({ WHATSAPP_FALLBACK_LOJA_ORIGINAL: '1' }), true)
})
