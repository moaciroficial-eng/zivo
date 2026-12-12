import { test } from 'node:test'
import assert from 'node:assert/strict'
import { casaProduto, separarTermos } from '../lib/busca-produtos.ts'

const polo = { nome: 'Polo Piquet', marca: 'Aramis', cor: 'Vermelho', categoria: 'Polos', genero: 'masculino', tamanhosDisp: ['P', 'M', 'GG'] }
const camiseta = { nome: 'Camiseta Básica', marca: 'Aramis', cor: 'Branco', categoria: 'Camisetas', genero: 'masculino', tamanhosDisp: ['G', 'G/G'] }
const calca = { nome: 'Calça Jeans Skinny', marca: 'TXC', cor: 'Azul', categoria: 'Calças', genero: 'masculino', tamanhosDisp: ['40', '42'] }

test('camiseta GG Aramis acha a camiseta Aramis com GG disponível', () => {
  assert.equal(casaProduto(camiseta, 'camiseta GG Aramis'), true)
  assert.equal(casaProduto(polo, 'camiseta GG Aramis'), false)
})

test('ordem dos termos não importa e acento é opcional', () => {
  assert.equal(casaProduto(camiseta, 'aramis gg camiseta'), true)
  assert.equal(casaProduto(calca, 'calcas jeans 42'), true)
  assert.equal(casaProduto(calca, '42 txc calça'), true)
})

test('tamanho precisa estar disponível', () => {
  assert.equal(casaProduto(polo, 'polo M aramis'), true)
  assert.equal(casaProduto(polo, 'polo G aramis'), false)
  assert.equal(casaProduto(calca, 'jeans 44'), false)
})

test('plural e sinônimo casam', () => {
  assert.equal(casaProduto(camiseta, 'camisetas aramis'), true)
  assert.equal(casaProduto(camiseta, 'tshirt gg'), true)
  assert.equal(casaProduto(polo, 'polos vermelho'), true)
})

test('busca vazia casa tudo; termo errado não casa', () => {
  assert.equal(casaProduto(polo, ''), true)
  assert.equal(casaProduto(polo, 'reserva'), false)
})

test('separarTermos separa tamanho de texto', () => {
  assert.deepEqual(separarTermos('camiseta GG Aramis 42'), { texto: ['camiseta', 'aramis'], tamanhos: ['gg', '42'] })
})
