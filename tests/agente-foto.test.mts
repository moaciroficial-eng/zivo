import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contemLink, legendaFotoProduto, validarPedidoFotos } from '../lib/agente-foto.ts'

test('link no texto do agente é detectado (cliente nunca recebe URL)', () => {
  assert.equal(contemLink('Olha essa: https://exemplo.com/foto.jpg'), true)
  assert.equal(contemLink('www.loja.com.br'), true)
  assert.equal(contemLink('veja em clubemoca.com.br/foto'), true)
  assert.equal(contemLink('Tenho essa no M, quer que eu separe?'), false)
  assert.equal(contemLink('Aramis índigo · Tam. M · R$ 179,90'), false)
})

test('pedido de fotos exige busca ou peças e limita a quantidade', () => {
  assert.equal(validarPedidoFotos({}).ok, false)
  assert.equal(validarPedidoFotos({ busca: 'https://x.com/a.jpg' }).ok, false)
  const ok = validarPedidoFotos({ busca: 'camiseta Aramis', tamanho: 'm' })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.pedido.tamanho, 'M')
    assert.equal(ok.pedido.limite, 3)
  }
  const teto = validarPedidoFotos({ busca: 'camiseta', limite: 50 })
  assert.equal(teto.ok, true)
  if (teto.ok) assert.equal(teto.pedido.limite, 5)
  assert.equal(validarPedidoFotos({ estoque_ids: ['1', '2', '3', '4', '5', '6'] }).ok, false)
})

test('legenda curta com peça, tamanho e preço, sem link', () => {
  const legenda = legendaFotoProduto({
    nome: 'Camiseta Aramis índigo', marca: 'Aramis', cor: 'índigo', tamanho: 'M', preco: 179.9,
  })
  assert.match(legenda, /Camiseta Aramis índigo/)
  assert.match(legenda, /Tam\. M/)
  assert.match(legenda, /179,90/)
  assert.equal(contemLink(legenda), false)
  const longa = legendaFotoProduto({ nome: 'X'.repeat(200), tamanho: 'GG', preco: null })
  assert.ok(longa.length < 90)
})
