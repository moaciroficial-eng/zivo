import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { autorizadoPorSegredo, segredoConfere } from '../lib/seguranca.ts'

/* Regressão do isolamento entre lojas (item 2 da fila de abertura).
   Prova de verdade com duas lojas depende do banco de teste separado;
   aqui travamos os padrões de código que já vazaram uma vez. */

const ler = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const ROTAS_INTERNAS = [
  'app/api/agentes/atendimento/route.ts',
  'app/api/agentes/dados/route.ts',
  'app/api/agentes/estoque/route.ts',
  'app/api/agentes/processar/route.ts',
  'app/api/gerente/executar/route.ts',
  'app/api/owner/comando/route.ts',
  'app/api/cron/aniversarios/route.ts',
  'app/api/cron/drenar-tarefas/route.ts',
  'app/api/cron/enriquecer-insights/route.ts',
  'app/api/cron/inteligencia/route.ts',
  'app/api/cron/inteligencia-v2/route.ts',
  'app/api/cron/mensagens-agendadas/route.ts',
  'app/api/whatsapp/debug/route.ts',
]

test('rota interna/cron: segredo ausente no servidor fecha a porta (fail-closed)', () => {
  assert.equal(autorizadoPorSegredo('Bearer qualquer', undefined), false)
  assert.equal(autorizadoPorSegredo('Bearer qualquer', ''), false)
  assert.equal(segredoConfere('qualquer', undefined), false)
  for (const rota of ROTAS_INTERNAS) {
    const s = ler(rota)
    assert.ok(s.includes('autorizadoPorSegredo'), `${rota} sem trava de segredo`)
    assert.ok(!/process\.env\.(WEBHOOK_SECRET|CRON_SECRET) &&/.test(s), `${rota} voltou a ser fail-open`)
  }
})

test('webhooks: Z-API e Meta recusam sem segredo configurado', () => {
  const zapi = ler('app/api/whatsapp/webhook/route.ts')
  assert.ok(zapi.includes('segredoConfere'), 'webhook Z-API sem conferência de token')
  assert.ok(!zapi.includes('tokenEsperado &&'), 'webhook Z-API voltou a ser fail-open')
  const meta = ler('app/api/whatsapp/meta/route.ts')
  assert.ok(meta.includes('if (!appSecret) return false'), 'webhook Meta voltou a aceitar sem segredo')
})

test('IDOR: rota logada que recebe id filtra pela loja do usuário', () => {
  const casos: [string, string][] = [
    ['app/api/agentes/enviar-sugestao/route.ts', ".eq('id', contatoId).eq('user_id', user.id)"],
    ['app/api/agentes/enviar-sugestao/route.ts', ".eq('id', logId).eq('user_id', user.id)"],
    ['app/api/clientes/calcular-insight/route.ts', ".eq('id', clienteId).eq('user_id', user.id)"],
    ['app/api/pos-venda/route.ts', ".eq('id', clienteId).eq('user_id', user.id)"],
    ['app/api/whatsapp/produtos-foto/route.ts', ".eq('id', contatoId).eq('user_id', user.id)"],
    ['app/api/whatsapp/marcar-lida/route.ts', ".eq('contato_id', contatoId).eq('user_id', user.id)"],
    ['app/api/whatsapp/foto/route.ts', ".eq('id', contatoId).eq('user_id', user.id)"],
  ]
  for (const [rota, trecho] of casos) {
    assert.ok(ler(rota).includes(trecho), `${rota} sem filtro de loja: ${trecho}`)
  }
  assert.ok(ler('app/api/whatsapp/foto/route.ts').includes('auth.getUser()'), 'foto sem login')
})

test('storage biblioteca: escrita só na pasta da própria loja', () => {
  const sql = ler('supabase/migrations/20261216000004_isolamento_storage_biblioteca.sql')
  assert.ok(sql.includes('auth.uid()::text'), 'migration sem trava por loja')
  assert.ok(!sql.includes('for select to public'), 'leitura pública via API voltou')
  for (const tela of ['app/campanhas/CampanhasClient.tsx', 'app/dashboard/DashboardClient.tsx']) {
    assert.ok(ler(tela).includes('campanhas/${user.id}/'), `${tela} subindo foto sem pasta da loja`)
  }
})
