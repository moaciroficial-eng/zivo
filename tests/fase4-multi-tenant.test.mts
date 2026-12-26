import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import {
  resolverContexto, pode, podeGerenciarMembro, tabelaAusente, type Membership,
} from '../lib/tenant-core.ts'
import {
  avaliarAcesso, avaliarDunning, limitesDoPlano, type Assinatura,
} from '../lib/assinatura.ts'
import { urlMidiaPrivada, pathMidiaPrivada, midiaPertenceAoTenant } from '../lib/midia-privada.ts'
import { lerSegredos, salvarSegredos } from '../lib/segredos.ts'

/* Fase 4 — estrutural multi-tenant. Prova das regras puras +
   travas mecânicas de código (IDOR, legado Z-API, segredos). */

const ler = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const DIA = 86400000
const AGORA = Date.parse('2026-12-26T12:00:00Z')

function membership(parcial: Partial<Membership>): Membership {
  return {
    organizationId: 'org-1', ownerUserId: 'dono-1', role: 'member',
    status: 'ativo', organizationStatus: 'ativa', isento: false, ...parcial,
  }
}

test('contexto: sem membership é legado (dono da própria loja, login atual intacto)', () => {
  const ctx = resolverContexto('user-1', [])
  assert.equal(ctx.tenantId, 'user-1')
  assert.equal(ctx.role, 'owner')
  assert.equal(ctx.legado, true)
})

test('contexto: funcionário resolve pro tenant do dono, com papel dele', () => {
  const ctx = resolverContexto('func-1', [membership({})])
  assert.equal(ctx.tenantId, 'dono-1')
  assert.equal(ctx.role, 'member')
  assert.equal(ctx.legado, false)
})

test('contexto: cookie de organização só vale se for membership ativa', () => {
  const ms = [
    membership({ organizationId: 'org-a', ownerUserId: 'dono-a', role: 'member' }),
    membership({ organizationId: 'org-b', ownerUserId: 'dono-b', role: 'manager' }),
  ]
  assert.equal(resolverContexto('u', ms, 'org-b').tenantId, 'dono-b')
  // cookie forjado pra loja alheia: ignora e cai numa membership real
  assert.equal(resolverContexto('u', ms, 'org-alheia').tenantId, 'dono-a')
  // membership revogada não conta
  const revogada = [membership({ status: 'revogado' })]
  assert.equal(resolverContexto('u', revogada).legado, true)
})

test('contexto: dono com loja própria + membro de outra prefere a própria sem cookie', () => {
  const ms = [
    membership({ organizationId: 'org-alheia', ownerUserId: 'outro', role: 'admin' }),
    membership({ organizationId: 'org-minha', ownerUserId: 'u', role: 'owner', isento: true }),
  ]
  const ctx = resolverContexto('u', ms)
  assert.equal(ctx.tenantId, 'u')
  assert.equal(ctx.isento, true)
})

test('permissões: funcionário atende e vende, sem valores/config/equipe/assinatura', () => {
  assert.equal(pode('member', 'whatsapp.atender'), true)
  assert.equal(pode('member', 'vendas.registrar'), true)
  assert.equal(pode('member', 'vendas.ver_valores'), false)
  assert.equal(pode('member', 'estoque.preco'), false)
  assert.equal(pode('member', 'configuracoes.editar'), false)
  assert.equal(pode('member', 'segredos.editar'), false)
  assert.equal(pode('member', 'equipe.gerenciar'), false)
  assert.equal(pode('manager', 'campanhas.disparar'), true)
  assert.equal(pode('manager', 'assinatura.gerenciar'), false)
  assert.equal(pode('admin', 'segredos.editar'), true)
  assert.equal(pode('owner', 'assinatura.gerenciar'), true)
})

test('equipe: admin não cria admin nem mexe no owner; gerente não gerencia', () => {
  assert.equal(podeGerenciarMembro('owner', 'admin', 'manager'), true)
  assert.equal(podeGerenciarMembro('owner', 'owner', 'admin'), false)
  assert.equal(podeGerenciarMembro('admin', 'member', 'manager'), true)
  assert.equal(podeGerenciarMembro('admin', 'member', 'admin'), false)
  assert.equal(podeGerenciarMembro('admin', 'admin', 'member'), false)
  assert.equal(podeGerenciarMembro('manager', 'member', 'member'), false)
})

function assinatura(parcial: Partial<Assinatura>): Assinatura {
  return {
    user_id: 'dono-1', plano: 'pro', status: 'trial',
    trial_ate: new Date(AGORA + 10 * DIA).toISOString(),
    gateway: null, gateway_sub_id: null, proximo_vencimento: null,
    isento: false, ...parcial,
  }
}

test('billing: isento (fundadora/Moca) nunca bloqueia, nem suspensa', () => {
  const a = avaliarAcesso(assinatura({ status: 'suspensa' }), { isento: true, enforce: true, agora: AGORA })
  assert.equal(a.ativo, true)
  assert.equal(a.bloqueado, false)
  assert.equal(avaliarDunning(assinatura({ status: 'inadimplente' }), { isento: true, agora: AGORA }), 'nenhuma')
})

test('billing: trial válido ativo; vencido tem carência e depois bloqueia', () => {
  assert.equal(avaliarAcesso(assinatura({}), { enforce: true, agora: AGORA }).emTrial, true)
  const carencia = avaliarAcesso(
    assinatura({ trial_ate: new Date(AGORA - 1 * DIA).toISOString() }),
    { enforce: true, agora: AGORA },
  )
  assert.equal(carencia.ativo, true)
  assert.equal(carencia.emCarencia, true)
  const vencido = avaliarAcesso(
    assinatura({ trial_ate: new Date(AGORA - 10 * DIA).toISOString() }),
    { enforce: true, agora: AGORA },
  )
  assert.equal(vencido.ativo, false)
  assert.equal(vencido.bloqueado, true)
  // sem enforcement (legado pré-migration): não bloqueia ninguém
  assert.equal(avaliarAcesso(
    assinatura({ trial_ate: new Date(AGORA - 10 * DIA).toISOString() }),
    { enforce: false, agora: AGORA },
  ).bloqueado, false)
})

test('billing: inadimplente tem 7 dias de carência; cancelada usa até o fim do período', () => {
  const inad = (dias: number) => assinatura({
    status: 'inadimplente',
    proximo_vencimento: new Date(AGORA - dias * DIA).toISOString(),
  })
  assert.equal(avaliarAcesso(inad(3), { enforce: true, agora: AGORA }).ativo, true)
  assert.equal(avaliarAcesso(inad(10), { enforce: true, agora: AGORA }).bloqueado, true)
  assert.equal(avaliarDunning(inad(3), { agora: AGORA }), 'avisar')
  assert.equal(avaliarDunning(inad(10), { agora: AGORA }), 'suspender')

  const cancelada = assinatura({
    status: 'cancelada',
    proximo_vencimento: new Date(AGORA + 5 * DIA).toISOString(),
  })
  assert.equal(avaliarAcesso(cancelada, { enforce: true, agora: AGORA }).ativo, true)
  const canceladaVencida = assinatura({
    status: 'cancelada',
    proximo_vencimento: new Date(AGORA - 1 * DIA).toISOString(),
  })
  assert.equal(avaliarAcesso(canceladaVencida, { enforce: true, agora: AGORA }).bloqueado, true)
})

test('billing: limites por plano; trial usa limites do Pro', () => {
  assert.equal(limitesDoPlano('essencial', 'ativa').membros, 2)
  assert.equal(limitesDoPlano('pro', 'ativa').membros, 10)
  assert.equal(limitesDoPlano(null, 'trial').iaMes, limitesDoPlano('pro', 'ativa').iaMes)
})

test('midia privada: url, path e trava de tenant', () => {
  const url = urlMidiaPrivada('dono-1/123-foto.jpg')
  assert.equal(url, '/api/whatsapp/midia/dono-1/123-foto.jpg')
  assert.equal(pathMidiaPrivada(url), 'dono-1/123-foto.jpg')
  assert.equal(pathMidiaPrivada('https://exemplo.com/foto.jpg'), null)
  assert.equal(pathMidiaPrivada('/api/whatsapp/midia/../segredo'), null)
  assert.equal(midiaPertenceAoTenant('dono-1/foto.jpg', 'dono-1'), true)
  assert.equal(midiaPertenceAoTenant('dono-2/foto.jpg', 'dono-1'), false)
  assert.equal(midiaPertenceAoTenant('dono-1-malicioso/foto.jpg', 'dono-1'), false)
})

test('tabelaAusente reconhece pré-migration (fallback legado)', () => {
  assert.equal(tabelaAusente({ code: '42P01' }), true)
  assert.equal(tabelaAusente({ code: 'PGRST205', message: 'Could not find the table' }), true)
  assert.equal(tabelaAusente({ code: '23505', message: 'duplicate key' }), false)
  assert.equal(tabelaAusente(null), false)
})

/* Admin falso mínimo pra provar leitura/escrita de segredos. */
function adminFalso(tabelas: Record<string, Record<string, unknown> | null>, erroSegredos?: { code: string; message: string }) {
  const gravados: Record<string, unknown>[] = []
  return {
    gravados,
    from(tabela: string) {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (tabela === 'loja_segredos' && erroSegredos) return { data: null, error: erroSegredos }
              return { data: tabelas[tabela] ?? null, error: null }
            },
          }),
        }),
        upsert: async (registro: Record<string, unknown>) => {
          if (tabela === 'loja_segredos' && erroSegredos) return { error: erroSegredos }
          gravados.push({ tabela, ...registro })
          return { error: null }
        },
      }
    },
  }
}

test('segredos: lê de loja_segredos; pré-migration cai pra coluna legada', async () => {
  const pos = adminFalso({ loja_segredos: { meta_access_token: 'token-novo' }, loja_config: { meta_access_token: 'token-velho' } })
  assert.equal((await lerSegredos(pos, 'dono-1')).meta_access_token, 'token-novo')

  const pre = adminFalso(
    { loja_config: { meta_access_token: 'token-legado' } },
    { code: '42P01', message: 'relation does not exist' },
  )
  assert.equal((await lerSegredos(pre, 'dono-1')).meta_access_token, 'token-legado')

  const escritaPre = adminFalso({}, { code: '42P01', message: 'relation does not exist' })
  const r = await salvarSegredos(escritaPre, 'dono-1', { meta_access_token: 'abc' })
  assert.equal(r.ok, true)
  assert.equal(escritaPre.gravados[0].tabela, 'loja_config')
})

test('legado Z-API/Evolution: nenhum código chama provedor não-oficial', () => {
  const arquivos: string[] = []
  const varrer = (dir: string) => {
    for (const entrada of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
      const caminho = `${dir}/${entrada.name}`
      if (entrada.isDirectory()) varrer(caminho)
      else if (/\.(ts|tsx)$/.test(entrada.name)) arquivos.push(caminho)
    }
  }
  varrer('app'); varrer('lib')
  for (const arquivo of arquivos) {
    const conteudo = ler(arquivo)
    assert.ok(!conteudo.includes('api.z-api.io'), `${arquivo} ainda chama Z-API`)
    assert.ok(!/process\.env\.(ZAPI_|EVOLUTION_)/.test(conteudo), `${arquivo} ainda lê env legada`)
    assert.ok(!conteudo.includes("whatsapp_provider: usaMeta ? 'meta' : 'zapi'"), `${arquivo} ainda oferece Z-API`)
  }
})

test('IDOR mecânico: rota autenticada não filtra tenant por user.id solto', () => {
  const rotas: string[] = []
  const varrer = (dir: string) => {
    for (const entrada of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
      const caminho = `${dir}/${entrada.name}`
      if (entrada.isDirectory()) varrer(caminho)
      else if (entrada.name === 'route.ts') rotas.push(caminho)
    }
  }
  varrer('app/api')
  // Exceções legítimas: aparelho da pessoa (push), PIN/convite/admin
  // (identidade, não tenant) e debug do fundador.
  const excecoes = [
    'app/api/push/', 'app/api/modo/', 'app/api/convite/', 'app/api/admin/',
    'app/api/debug/whatsapp/', 'app/api/fiscal/diagnostico/',
  ]
  for (const rota of rotas) {
    if (excecoes.some(e => rota.startsWith(e))) continue
    const conteudo = ler(rota)
    if (!conteudo.includes('auth.getUser()')) continue
    assert.ok(
      !conteudo.includes(".eq('user_id', user.id)"),
      `${rota} filtra tenant por user.id (funcionário cairia na loja errada/vazia)`,
    )
    assert.ok(
      !/user_id:\s*user\.id/.test(conteudo),
      `${rota} grava user_id do login em vez do tenant`,
    )
  }
})

test('migrations fase 4: backfill isento, segredos zerados, bucket privado, rollback descrito', () => {
  const m1 = ler('supabase/migrations/20261226000002_fase4_organizations_billing.sql')
  assert.ok(m1.includes('create table if not exists public.organizations'))
  assert.ok(m1.includes('create table if not exists public.organization_members'))
  assert.ok(m1.includes('ordem = 1'), 'backfill sem tenant 1 isento')
  assert.ok(m1.includes('ROLLBACK'), 'migration 1 sem rollback')
  const m2 = ler('supabase/migrations/20261226000003_fase4_rls_segredos_storage.sql')
  assert.ok(m2.includes('create table if not exists public.loja_segredos'))
  assert.ok(m2.includes('revoke all on table public.loja_segredos from anon, authenticated'))
  assert.ok(m2.includes("'conversas', 'conversas', false"), 'bucket conversas não nasce privado')
  assert.ok(m2.includes('eh_membro_da_loja(user_id)'), 'RLS sem membership')
  assert.ok(m2.includes('drop column if exists zapi_token'), 'credencial Z-API não destruída')
  assert.ok(m2.includes('ROLLBACK'), 'migration 2 sem rollback')
  assert.equal(existsSync(new URL('../app/api/cron/billing-dunning/route.ts', import.meta.url)), true)
})
