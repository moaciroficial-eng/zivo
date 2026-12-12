import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  nomeAutomaticoOferta, ofertaCombinaBusca, resumoPrecosOferta,
  filtrarPecasEnviaveis, sanitizarPecasOferta, type PecaOferta,
} from '../lib/ofertas.ts'

const peca = (extra: Partial<PecaOferta> = {}): PecaOferta => ({
  estoque_id: 'e1', nome: 'Camiseta Lisa', marca: 'Aramis', foto_url: 'https://x/f.jpg',
  tamanhos: ['M'], preco_de: 200, preco_por: 150, ...extra,
})

test('nome automático: cliente + tamanho + data', () => {
  assert.equal(
    nomeAutomaticoOferta({ clienteNome: 'Marcos Silva', pecas: [peca()], createdAt: '2026-12-12T15:00:00Z' }),
    'Marcos · M · 12/12',
  )
  assert.equal(
    nomeAutomaticoOferta({ clienteNome: null, pecas: [peca({ tamanhos: ['P', 'M'] })], createdAt: null }),
    'Oferta · P/M',
  )
})

test('busca: nome, cliente, peça, marca e tamanho exato', () => {
  const of = { nome: 'Marcos · M · 12/12', clienteNome: 'Marcos Silva', pecas: [peca()] }
  assert.equal(ofertaCombinaBusca(of, ''), true)
  assert.equal(ofertaCombinaBusca(of, 'marcos'), true)
  assert.equal(ofertaCombinaBusca(of, 'camiseta aramis'), true)
  assert.equal(ofertaCombinaBusca(of, 'M'), true)
  assert.equal(ofertaCombinaBusca(of, 'GG'), false)
  assert.equal(ofertaCombinaBusca(of, 'marcos gg'), false)
  assert.equal(ofertaCombinaBusca(of, 'bermuda'), false)
})

test('resumo de preços: de/por e desconto em R$', () => {
  const r = resumoPrecosOferta([peca(), peca({ estoque_id: 'e2', preco_de: null, preco_por: 100 }), peca({ estoque_id: 'e3', preco_por: null })])
  assert.deepEqual(r, { totalDe: 300, totalPor: 250, desconto: 50, comPreco: 2 })
})

test('recheck de envio: esgotado e tamanho acabado não enviam', () => {
  const pecas = [
    peca(),
    peca({ estoque_id: 'e2', nome: 'Bermuda', tamanhos: ['42'] }),
    peca({ estoque_id: 'e3', nome: 'Polo', tamanhos: ['G'] }),
    peca({ estoque_id: 'e4', nome: 'Calça', tamanhos: ['40', '42'] }),
  ]
  const estoque = [
    { id: 'e1', status: 'disponivel', tamanhos: [{ tamanho: 'M', qtd: 2 }] },
    { id: 'e2', status: 'vendido', tamanhos: [{ tamanho: '42', qtd: 1 }] },
    { id: 'e3', status: 'disponivel', tamanhos: [{ tamanho: 'M', qtd: 1 }] },
    { id: 'e4', status: 'disponivel', tamanhos: [{ tamanho: '40', qtd: 0 }, { tamanho: '42', qtd: 1 }] },
  ]
  const { enviaveis, removidas } = filtrarPecasEnviaveis(pecas, estoque)
  assert.deepEqual(enviaveis.map(p => p.estoque_id), ['e1', 'e4'])
  assert.deepEqual(enviaveis[1].tamanhos, ['42'])
  assert.deepEqual(removidas, [
    { nome: 'Bermuda', motivo: 'esgotado' },
    { nome: 'Polo', motivo: 'tamanho' },
  ])
})

test('sanitizar peças: aceita válida, rejeita malformada', () => {
  assert.equal(sanitizarPecasOferta([peca()])?.length, 1)
  assert.equal(sanitizarPecasOferta([]), null)
  assert.equal(sanitizarPecasOferta([{ ...peca(), preco_por: -1 }]), null)
  assert.equal(sanitizarPecasOferta([{ ...peca(), foto_url: '' }]), null)
  assert.equal(sanitizarPecasOferta('lixo'), null)
})
