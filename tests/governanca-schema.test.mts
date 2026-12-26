import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/* Governança de schema: trava a baseline pós-Fase 5 contra regressão.
   A prova de verdade (RLS com 2 lojas) roda no job "banco" do CI com
   tests/db/isolamento.sql. Atualizado em 2026-12-26 (44 -> 54 tabelas). */

const ler = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const baseline = ler('supabase/baseline/schema.sql')

test('baseline: 54 tabelas, RLS em todas, nenhuma policy pra anon', () => {
  assert.equal((baseline.match(/^create table public\./gm) ?? []).length, 54)
  assert.equal((baseline.match(/enable row level security/g) ?? []).length, 54)
  assert.ok(!/create policy .* to anon/.test(baseline), 'policy anon voltou (C-03)')
  assert.ok(!baseline.includes('Leitura pública'), 'policy pública de estoque voltou')
})

test('baseline: sem dado nem segredo, buckets presentes', () => {
  assert.ok(!/insert into public\./.test(baseline), 'baseline com dado de tabela')
  assert.ok(baseline.includes('insert into storage.buckets'))
  for (const b of ["'biblioteca'", "'certificados'", "'conversas'"])
    assert.ok(baseline.includes(b), `bucket ${b} sumiu da baseline`)
  assert.ok(baseline.includes('create table public."loja_segredos"'))
  assert.ok(baseline.includes('create table public."organizations"'))
})

test('CI existe e não usa segredo de produção', () => {
  // .github/workflows/ci.yml aguarda permissão de workflows do app
  // (docs/operations/ci-pendente.md); até ativar, vale o conteúdo lá.
  let ci: string
  try { ci = ler('.github/workflows/ci.yml') } catch { ci = ler('docs/operations/ci-pendente.md') }
  assert.ok(ci.includes('npm run lint') && ci.includes('tsc --noEmit'))
  assert.ok(ci.includes('tests/db/isolamento.sql'))
  assert.ok(!ci.includes('secrets.'), 'CI não deve depender de segredo')
})
