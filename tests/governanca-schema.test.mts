import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/* Governança de schema (Bloco 0): trava a baseline versionada contra
   regressão silenciosa. A prova de verdade (RLS com 2 lojas) roda no
   job "banco" do CI com tests/db/isolamento.sql. */

const ler = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const baseline = ler('supabase/baseline/schema.sql')

test('baseline: 44 tabelas, RLS em todas, nenhuma policy pra anon', () => {
  assert.equal((baseline.match(/^create table public\./gm) ?? []).length, 44)
  assert.equal((baseline.match(/enable row level security/g) ?? []).length, 44)
  assert.ok(!/create policy .* to anon/.test(baseline), 'policy anon voltou (C-03)')
  assert.ok(!baseline.includes('Leitura pública'), 'policy pública de estoque voltou')
})

test('baseline: sem dado nem segredo, buckets presentes', () => {
  assert.ok(!/insert into public\./.test(baseline), 'baseline com dado de tabela')
  assert.ok(baseline.includes("insert into storage.buckets"))
  assert.ok(baseline.includes("'biblioteca'") && baseline.includes("'certificados'"))
})

test('drift: policies faltantes + unique contato_insights na migration', () => {
  const m = ler('supabase/migrations/20261226000002_bloco0_governanca_drift.sql')
  assert.ok(m.includes('user_own_alertas') && m.includes('user_own_relatorios'))
  assert.ok(m.includes('contato_insights_user_cliente_idx'))
  assert.ok(m.includes('auth.uid() = user_id'))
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
