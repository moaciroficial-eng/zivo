import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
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
  'app/api/cron/billing-dunning/route.ts',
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

test('webhook Meta recusa sem segredo; rotas legadas Z-API/Evolution não existem', () => {
  const meta = ler('app/api/whatsapp/meta/route.ts')
  assert.ok(meta.includes('if (!appSecret) return false'), 'webhook Meta voltou a aceitar sem segredo')
  // WhatsApp é só Cloud API oficial (Moacir, 2026-12-26): legado removido.
  for (const rota of [
    'app/api/whatsapp/webhook/route.ts', 'app/api/whatsapp/status/route.ts',
    'app/api/whatsapp/foto/route.ts', 'app/api/whatsapp/reconnect/route.ts',
    'app/api/whatsapp/debug/route.ts',
  ]) {
    assert.equal(existsSync(new URL(`../${rota}`, import.meta.url)), false, `${rota} legada voltou`)
  }
})

test('IDOR: rota logada que recebe id filtra pela loja do usuário', () => {
  const casos: [string, string][] = [
    ['app/api/agentes/enviar-sugestao/route.ts', ".eq('id', contatoId).eq('user_id', tenantId)"],
    ['app/api/agentes/enviar-sugestao/route.ts', ".eq('id', logId).eq('user_id', tenantId)"],
    ['app/api/clientes/calcular-insight/route.ts', ".eq('id', clienteId).eq('user_id', tenantId)"],
    ['app/api/pos-venda/route.ts', ".eq('id', clienteId).eq('user_id', tenantId)"],
    ['app/api/whatsapp/produtos-foto/route.ts', ".eq('id', contatoId).eq('user_id', tenantId)"],
    ['app/api/whatsapp/marcar-lida/route.ts', ".eq('contato_id', contatoId).eq('user_id', tenantId)"],
    ['app/api/whatsapp/apagar-conversa/route.ts', ".eq('id', contatoId).eq('user_id', tenantId)"],
    ['app/api/whatsapp/ofertas/historico/route.ts', ".eq('contato_id', contatoId).eq('user_id', tenantId)"],
  ]
  for (const [rota, trecho] of casos) {
    assert.ok(ler(rota).includes(trecho), `${rota} sem filtro de loja: ${trecho}`)
  }
  assert.ok(ler('app/api/whatsapp/midia/[...path]/route.ts').includes('midiaPertenceAoTenant'), 'midia privada sem trava de tenant')
})

test('storage biblioteca: escrita só na pasta da própria loja', () => {
  const sql = ler('supabase/migrations/20261216000004_isolamento_storage_biblioteca.sql')
  assert.ok(sql.includes('auth.uid()::text'), 'migration sem trava por loja')
  assert.ok(!sql.includes('for select to public'), 'leitura pública via API voltou')
  for (const tela of ['app/campanhas/CampanhasClient.tsx', 'app/dashboard/DashboardClient.tsx']) {
    assert.ok(ler(tela).includes('campanhas/${user.id}/'), `${tela} subindo foto sem pasta da loja`)
  }
})
