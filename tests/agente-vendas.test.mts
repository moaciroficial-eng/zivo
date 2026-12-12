import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agenteAutorizado, agenteConfigurado, agenteUserId, avisosItens,
  montarParcelas, resumoRascunho, totalItens, validarEntradaRascunho,
  type RascunhoNormalizado,
} from '../lib/agente-vendas.ts'

const ENV = { AGENTE_API_KEY: 'chave-do-agente', AGENTE_USER_ID: '123e4567-e89b-12d3-a456-426614174000' }

test('agente: sem chave configurada ninguém entra (fail-closed)', () => {
  assert.equal(agenteAutorizado('Bearer qualquer', {}), false)
  assert.equal(agenteAutorizado('Bearer qualquer', { AGENTE_API_KEY: '' }), false)
  assert.equal(agenteConfigurado({}), false)
  assert.equal(agenteConfigurado({ AGENTE_API_KEY: 'x' }), false)
})

test('agente: chave certa entra, errada não; loja é explícita, sem chute', () => {
  assert.equal(agenteAutorizado('Bearer chave-do-agente', ENV), true)
  assert.equal(agenteAutorizado('Bearer outra', ENV), false)
  assert.equal(agenteAutorizado(null, ENV), false)
  assert.equal(agenteUserId(ENV), ENV.AGENTE_USER_ID)
  assert.equal(agenteUserId({ AGENTE_USER_ID: 'loja-original' }), null)
  assert.equal(agenteUserId({}), null)
})

test('agente: sem AGENTE_USER_ID reaproveita o WHATSAPP_USER_ID já configurado', () => {
  const loja = '123e4567-e89b-12d3-a456-426614174001'
  assert.equal(agenteUserId({ WHATSAPP_USER_ID: loja }), loja)
  assert.equal(agenteConfigurado({ AGENTE_API_KEY: 'x', WHATSAPP_USER_ID: loja }), true)
  // AGENTE_USER_ID explícito ganha do WHATSAPP_USER_ID.
  assert.equal(
    agenteUserId({ AGENTE_USER_ID: ENV.AGENTE_USER_ID, WHATSAPP_USER_ID: loja }),
    ENV.AGENTE_USER_ID,
  )
  // Explícito inválido fecha a portinha: não cai para o outro.
  assert.equal(agenteUserId({ AGENTE_USER_ID: 'errado', WHATSAPP_USER_ID: loja }), null)
  assert.equal(agenteUserId({ WHATSAPP_USER_ID: 'errado' }), null)
  assert.equal(agenteConfigurado({ AGENTE_API_KEY: 'x', WHATSAPP_USER_ID: 'errado' }), false)
})

test('rascunho inválido: sem item, sem tamanho, pagamento errado, crediário sem cliente', () => {
  const erros = validarEntradaRascunho({ itens: [], forma_pagamento: 'fiado' })
  assert.ok(erros.length >= 2)
  assert.ok(validarEntradaRascunho({
    itens: [{ nome: 'Camiseta' }], forma_pagamento: 'pix',
  }).some(e => e.includes('tamanho')))
  assert.ok(validarEntradaRascunho({
    itens: [{ referencia: 'ABC', tamanho: 'M' }], forma_pagamento: 'crediario',
  }).some(e => e.includes('cliente')))
  assert.deepEqual(validarEntradaRascunho({
    cliente_nome: 'Camila Marçal',
    itens: [{ referencia: 'ABC', tamanho: 'M', quantidade: 1 }],
    forma_pagamento: 'pix', agradecimento_whatsapp: true, nota_fiscal: false,
  }), [])
})

test('total e parcelas: desconto, centavos na última, fevereiro sem pulo', () => {
  assert.equal(totalItens([{ quantidade: 2, preco_unitario: 100, desconto_percentual: 10 }]), 180)
  const parcelas = montarParcelas(100, 0, 3, '2027-01-31')
  assert.deepEqual(parcelas.map(p => p.valor), [33.33, 33.33, 33.34])
  assert.deepEqual(parcelas.map(p => p.data_vencimento), ['2027-01-31', '2027-02-28', '2027-03-31'])
})

test('avisos: estoque insuficiente e preço divergente aparecem antes de confirmar', () => {
  const avisos = avisosItens([{
    estoque_id: 'x', nome: 'Polo', marca: 'Aramis', referencia: 'R1', tamanho: 'M',
    quantidade: 2, preco_unitario: 150, desconto_percentual: 0,
    preco_cadastro: 199.9, estoque_disponivel: 1,
  }])
  assert.equal(avisos.length, 2)
  assert.ok(avisos[0].includes('Estoque insuficiente'))
  assert.ok(avisos[1].includes('Preço diferente'))
})

test('resumo: toggles de agradecimento e nota fiscal ficam explícitos', () => {
  const r: RascunhoNormalizado = {
    cliente_id: null, cliente_nome: 'Camila Marçal',
    itens: [{
      estoque_id: 'x', nome: 'Polo', marca: 'Aramis', referencia: 'R1', tamanho: 'M',
      quantidade: 1, preco_unitario: 199.9, desconto_percentual: 0,
      preco_cadastro: 199.9, estoque_disponivel: 3,
    }],
    forma_pagamento: 'pix', parcelas: null, entrada: 0, primeira_parcela: null,
    data_venda: '2026-12-12', agradecimento_whatsapp: true, nota_fiscal: false,
    cpf_nota: null, observacao: null, origem: 'foto-etiquetas', total: 199.9, avisos: [],
  }
  const resumo = resumoRascunho(r)
  assert.ok(resumo.includes('Camila Marçal'))
  assert.ok(resumo.includes('Agradecimento no WhatsApp: ligado'))
  assert.ok(resumo.includes('Nota fiscal: desligada'))
})
