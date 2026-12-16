import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  REF_SUPABASE_PRODUCAO,
  analisarUrlSupabase,
  classificarAmbiente,
  classificarBanco,
} from '../lib/ambiente.ts'

const URL_PRODUCAO = `https://${REF_SUPABASE_PRODUCAO}.supabase.co`
// Ref fictício de um projeto de teste (não é projeto real nenhum).
const URL_TESTE = 'https://abcdefghijklmnopqrst.supabase.co'

test('preview + banco de produção = perigo com faixa vermelha', () => {
  const r = classificarAmbiente({
    VERCEL_ENV: 'preview',
    NODE_ENV: 'production', // preview na Vercel roda com NODE_ENV=production
    NEXT_PUBLIC_SUPABASE_URL: URL_PRODUCAO,
  })
  assert.equal(r.ambiente, 'preview')
  assert.equal(r.banco, 'producao')
  assert.equal(r.perigoBancoProducao, true)
  assert.equal(r.faixa, 'perigo')
  assert.match(r.mensagemFaixa ?? '', /PREVIEW usando banco de PRODUÇÃO/)
})

test('preview + banco de teste = ok com faixa discreta', () => {
  const r = classificarAmbiente({
    VERCEL_ENV: 'preview',
    NODE_ENV: 'production',
    NEXT_PUBLIC_SUPABASE_URL: URL_TESTE,
  })
  assert.equal(r.ambiente, 'preview')
  assert.equal(r.banco, 'teste')
  assert.equal(r.perigoBancoProducao, false)
  assert.equal(r.faixa, 'teste')
})

test('produção + banco de produção = ok e nenhuma faixa', () => {
  const r = classificarAmbiente({
    VERCEL_ENV: 'production',
    NODE_ENV: 'production',
    NEXT_PUBLIC_SUPABASE_URL: URL_PRODUCAO,
  })
  assert.equal(r.ambiente, 'producao')
  assert.equal(r.banco, 'producao')
  assert.equal(r.perigoBancoProducao, false)
  assert.equal(r.faixa, null)
  assert.equal(r.mensagemFaixa, null)
})

test('produção nunca mostra faixa, mesmo com banco estranho', () => {
  const r = classificarAmbiente({
    VERCEL_ENV: 'production',
    NODE_ENV: 'production',
    NEXT_PUBLIC_SUPABASE_URL: URL_TESTE,
  })
  assert.equal(r.banco, 'teste')
  assert.equal(r.faixa, null)
})

test('URL ausente ou inválida = banco desconhecido, sem chutar', () => {
  for (const url of [undefined, '', '   ', 'não é url', 'https://exemplo.com']) {
    assert.equal(classificarBanco(url), 'desconhecido')
    const r = classificarAmbiente({
      VERCEL_ENV: 'preview',
      NODE_ENV: 'production',
      NEXT_PUBLIC_SUPABASE_URL: url,
    })
    assert.equal(r.banco, 'desconhecido')
    assert.equal(r.faixa, 'perigo')
    assert.match(r.mensagemFaixa ?? '', /DESCONHECIDO/)
  }
})

test('desenvolvimento + banco de produção também é perigo', () => {
  const r = classificarAmbiente({
    NODE_ENV: 'development',
    NEXT_PUBLIC_SUPABASE_URL: URL_PRODUCAO,
  })
  assert.equal(r.ambiente, 'desenvolvimento')
  assert.equal(r.perigoBancoProducao, true)
  assert.equal(r.faixa, 'perigo')
})

test('Supabase local conta como banco de teste', () => {
  assert.equal(classificarBanco('http://localhost:54321'), 'teste')
  assert.equal(classificarBanco('http://127.0.0.1:54321'), 'teste')
})

test('extrai ref e host da URL sem expor caminho nem chave', () => {
  const r = analisarUrlSupabase(`${URL_PRODUCAO}/rest/v1/`)
  assert.equal(r.ref, REF_SUPABASE_PRODUCAO)
  assert.equal(r.host, `${REF_SUPABASE_PRODUCAO}.supabase.co`)
  assert.deepEqual(analisarUrlSupabase(undefined), {
    ref: null,
    host: null,
    local: false,
  })
})
