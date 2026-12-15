import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  erroSemColunaReferencias, mesclarReferencias, parseReferencias,
} from '../lib/fotos-referencia.ts'

const detalhes = { url: 'https://x/d.jpg', storage_path: 'u/d.jpg', papel: 'detalhes' as const }
const tecido = { url: 'https://x/t.jpg', storage_path: 'u/t.jpg', papel: 'tecido' as const }

test('parseReferencias: só válidas, uma por papel, máx. 2', () => {
  assert.deepEqual(parseReferencias(null), [])
  assert.deepEqual(parseReferencias('lixo'), [])
  assert.deepEqual(parseReferencias([detalhes, tecido]), [detalhes, tecido])
  assert.deepEqual(
    parseReferencias([detalhes, { ...detalhes, url: 'https://x/outra.jpg' }]),
    [detalhes],
  )
  assert.deepEqual(parseReferencias([{ url: '', storage_path: 'u/x.jpg', papel: 'detalhes' }]), [])
  assert.deepEqual(parseReferencias([{ url: 'https://x/a.jpg', storage_path: 'u/a.jpg', papel: 'frente' }]), [])
  assert.deepEqual(parseReferencias([null, 42, tecido]), [tecido])
})

test('mesclarReferencias: nova ganha do mesmo papel e antiga sai pra limpeza', () => {
  const novoDetalhes = { url: 'https://x/d2.jpg', storage_path: 'u/d2.jpg', papel: 'detalhes' as const }
  const { finais, substituidas } = mesclarReferencias([detalhes, tecido], [novoDetalhes])
  assert.deepEqual(finais, [tecido, novoDetalhes])
  assert.deepEqual(substituidas, [detalhes])
  assert.deepEqual(mesclarReferencias([], [detalhes]).finais, [detalhes])
})

test('erroSemColunaReferencias: só erro de coluna ausente da migration nova', () => {
  assert.equal(erroSemColunaReferencias({
    message: "Could not find the 'fotos_referencia' column of 'biblioteca_fotos' in the schema cache",
  }), true)
  assert.equal(erroSemColunaReferencias({
    message: 'column biblioteca_fotos.fotos_referencia does not exist',
  }), true)
  assert.equal(erroSemColunaReferencias({ message: 'permission denied for table biblioteca_fotos' }), false)
  assert.equal(erroSemColunaReferencias(null), false)
  assert.equal(erroSemColunaReferencias(undefined), false)
})
