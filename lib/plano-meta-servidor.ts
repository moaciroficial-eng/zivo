/* Plano diário da meta montado pela Muse (portinha do agente).
   Substitui o redator pago (Anthropic) do /api/gerar-plano: o Terny
   entrega TODO o contexto vivo da loja — meta, ritmo de venda,
   estoque, clientes e comportamento, calendário de datas
   comemorativas e aniversários — e a Muse pensa o plano como um
   sócio, não como regra engessada. As oportunidades produto×cliente
   do motor vão como PISTA (o que a regra enxerga), nunca como ordem:
   quem decide é a Muse, e quem aprova é o dono.
   A escrita passa pelas travas de lib/plano-meta.ts (desconto nunca
   abaixo do custo, produto com estoque, cliente real) e o plano
   nasce 'aguardando_aprovacao' — nenhuma mensagem sai antes do sim.
   Levantar Caixa é outra parada (queima ligeira sem plano) e não
   passa por aqui. */

import { NextResponse } from 'next/server'
import { gerarOportunidades } from '@/lib/inteligencia/oportunidades'
import { proximasDatas } from '@/lib/datas-comemorativas'
import { validarPlanoMeta, statusEfetivoPlano, type PlanoStatus } from '@/lib/plano-meta'
import type { ContextoAgente } from '@/lib/agente-servidor'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

export const MIGRACAO_PLANO =
  'Plano da Muse ainda não ativado no banco: aplique a migration 20261216000001_plano_meta_muse.sql no Supabase.'

export function erroSemColunaPlano(erro: { message: string } | null): boolean {
  return !!erro && /(plano_status|plano_pedido_em|plano_aprovado_em)/.test(erro.message)
    && /(does not exist|schema cache|column)/.test(erro.message)
}

export function hojeLoja(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
}

export function mesAtualLoja(): string {
  return hojeLoja().slice(0, 7)
}

function rangeMes(mes: string) {
  const [y, m] = mes.split('-').map(Number)
  const fim = new Date(y, m, 1)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { start: `${y}-${pad(m)}-01`, end: `${fim.getFullYear()}-${pad(fim.getMonth() + 1)}-01` }
}

const COLUNAS_META =
  'id, mes, valor_meta, plano, plano_gerado_em, plano_vendido_base, plano_status, plano_pedido_em, plano_aprovado_em, dividas_atuais, despesas_fixas_mensais, capital_de_giro, situacao_financeira'
const COLUNAS_META_LEGADO =
  'id, mes, valor_meta, plano, plano_gerado_em, plano_vendido_base, dividas_atuais, despesas_fixas_mensais, capital_de_giro, situacao_financeira'

export async function lerMeta(admin: Admin, userId: string, mes: string) {
  const consulta = (colunas: string) => admin.from('metas').select(colunas)
    .eq('user_id', userId).eq('mes', mes).maybeSingle()
  let { data, error } = await consulta(COLUNAS_META)
  let ativado = true
  if (erroSemColunaPlano(error)) {
    ativado = false
    ;({ data, error } = await consulta(COLUNAS_META_LEGADO))
  }
  return { meta: data, error, ativado }
}

type EstoqueRow = {
  id: string; nome: string; marca: string | null; cor: string | null; categoria: string | null
  tamanhos: { tamanho: string; qtd: number }[] | null
  preco_venda: number | null; preco_promocional: number | null; preco_custo: number | null
  created_at: string | null; status: string | null
}

function estoqueTotal(p: EstoqueRow): number {
  return (p.tamanhos ?? []).reduce((s, t) => s + (Number(t.qtd) || 0), 0)
}

function precoEfetivo(p: EstoqueRow): number | null {
  const v = p.preco_promocional ?? p.preco_venda
  return v != null ? Number(v) : null
}

/* Contexto completo pra Muse pensar o plano do dia. Tudo da loja do
   agente, com tetos pra resposta não explodir. */
export async function contextoPlano(ctx: ContextoAgente, mesPedido?: string | null) {
  const mes = /^\d{4}-\d{2}$/.test(mesPedido ?? '') ? mesPedido! : mesAtualLoja()
  const hoje = hojeLoja()
  const { meta, error, ativado } = await lerMeta(ctx.admin, ctx.userId, mes)
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  if (!meta) {
    return NextResponse.json(
      { ok: false, erro: `Sem meta definida pra ${mes}. O dono precisa definir a meta no Painel primeiro.`, mes, hoje },
      { status: 404 },
    )
  }

  const { start, end } = rangeMes(mes)
  const [vendasMesRes, vendasRecentesRes, estoqueRes, clientesRes] = await Promise.all([
    ctx.admin.from('vendas').select('valor, data_venda, cliente_id')
      .eq('user_id', ctx.userId).gte('data_venda', start).lt('data_venda', end),
    ctx.admin.from('vendas').select('valor, data_venda, cliente_id, produtos')
      .eq('user_id', ctx.userId).order('data_venda', { ascending: false }).limit(300),
    ctx.admin.from('estoque')
      .select('id, nome, marca, cor, categoria, tamanhos, preco_venda, preco_promocional, preco_custo, created_at, status')
      .eq('user_id', ctx.userId).not('preco_venda', 'is', null).neq('status', 'vendido')
      .order('created_at', { ascending: false }).limit(400),
    ctx.admin.from('clientes')
      .select('id, nome, telefone, data_nascimento, genero, tamanho_camiseta, tamanho_calca, tamanho_tenis, compra_para, observacoes')
      .eq('user_id', ctx.userId).limit(500),
  ])

  const vendasMes = vendasMesRes.data ?? []
  const vendido = vendasMes.reduce((s: number, v: { valor: number }) => s + Number(v.valor), 0)
  const valorMeta = Number(meta.valor_meta)
  const restante = Math.max(0, valorMeta - vendido)
  const [ano, mesNum] = mes.split('-').map(Number)
  const diasNoMes = new Date(ano, mesNum, 0).getDate()
  const diaHoje = mes === hoje.slice(0, 7) ? Number(hoje.slice(8, 10)) : (mes < hoje.slice(0, 7) ? diasNoMes : 0)
  const diasRestantes = Math.max(0, diasNoMes - diaHoje + (diaHoje > 0 && diaHoje <= diasNoMes ? 1 : 0))
  const diasPassados = Math.max(1, Math.min(diaHoje, diasNoMes))

  /* Ritmo real: últimos 7 e 30 dias, e projeção se nada mudar. */
  const hojeMs = new Date(`${hoje}T12:00:00`).getTime()
  const somaJanela = (dias: number) => (vendasRecentesRes.data ?? [])
    .filter((v: { data_venda: string }) => hojeMs - new Date(`${String(v.data_venda).slice(0, 10)}T12:00:00`).getTime() < dias * 86400000)
    .reduce((s: number, v: { valor: number }) => s + Number(v.valor), 0)
  const vendido7d = somaJanela(7)
  const vendido30d = somaJanela(30)

  const ultimaCompra = new Map<string, string>()
  const comprasPorCliente = new Map<string, number>()
  for (const v of vendasRecentesRes.data ?? []) {
    if (!v.cliente_id) continue
    comprasPorCliente.set(v.cliente_id, (comprasPorCliente.get(v.cliente_id) ?? 0) + 1)
    if (!ultimaCompra.has(v.cliente_id)) ultimaCompra.set(v.cliente_id, String(v.data_venda).slice(0, 10))
  }

  const produtos = ((estoqueRes.data ?? []) as EstoqueRow[])
    .map(p => {
      const preco = precoEfetivo(p)
      const custo = p.preco_custo != null ? Number(p.preco_custo) : null
      const dias = p.created_at ? Math.floor((hojeMs - new Date(p.created_at).getTime()) / 86400000) : null
      return {
        id: p.id, nome: p.nome, marca: p.marca, cor: p.cor, categoria: p.categoria,
        preco_venda: preco, preco_custo: custo,
        margem_pct: preco && custo != null && preco > 0 ? Math.round(((preco - custo) / preco) * 100) : null,
        estoque: estoqueTotal(p),
        tamanhos: (p.tamanhos ?? []).filter(t => Number(t.qtd) > 0).map(t => ({ tamanho: String(t.tamanho), qtd: Number(t.qtd) })),
        dias_em_estoque: dias,
        sinal: dias == null ? null : dias >= 60 ? 'encalhado' : dias >= 30 ? 'parado' : dias <= 14 ? 'novidade' : null,
      }
    })
    .filter(p => p.estoque > 0 && p.preco_venda != null && p.preco_venda > 0)

  const clientesBase = clientesRes.data ?? []
  const insightsRes = clientesBase.length
    ? await ctx.admin.from('contato_insights')
        .select('cliente_id, marcas_favoritas, tamanhos, ticket_medio, tendencia, ritmo_compra_dias, mes_pico, gift_buyer_score')
        .eq('user_id', ctx.userId).in('cliente_id', clientesBase.map((c: { id: string }) => c.id))
    : { data: [] }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insights = new Map<string, any>((insightsRes.data ?? []).map((i: any) => [i.cliente_id, i]))

  const clientes = clientesBase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((c: any) => {
      const ultima = ultimaCompra.get(c.id) ?? null
      const ins = insights.get(c.id)
      return {
        id: c.id, nome: c.nome, telefone: c.telefone ?? null,
        dias_sem_comprar: ultima ? Math.floor((hojeMs - new Date(`${ultima}T12:00:00`).getTime()) / 86400000) : null,
        compras_registradas: comprasPorCliente.get(c.id) ?? 0,
        marcas_favoritas: ins?.marcas_favoritas ?? null,
        tamanhos: ins?.tamanhos ?? [c.tamanho_camiseta, c.tamanho_calca, c.tamanho_tenis].filter(Boolean),
        ticket_medio: ins?.ticket_medio != null ? Math.round(Number(ins.ticket_medio)) : null,
        tendencia: ins?.tendencia ?? null,
        ritmo_compra_dias: ins?.ritmo_compra_dias ?? null,
        comprador_presente: (ins?.gift_buyer_score ?? 0) > 40 || (c.compra_para && c.compra_para !== 'si_mesmo'),
        compra_para: c.compra_para ?? null,
        nota_dono: c.observacoes ?? null,
      }
    })
    .sort((a: { dias_sem_comprar: number | null }, b: { dias_sem_comprar: number | null }) =>
      (a.dias_sem_comprar ?? 9999) - (b.dias_sem_comprar ?? 9999))
    .slice(0, 120)

  const aniversarios = clientesBase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((c: any) => c.data_nascimento)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((c: any) => {
      const [, m, d] = String(c.data_nascimento).split('-').map(Number)
      const anoHoje = Number(hoje.slice(0, 4))
      let alvo = new Date(anoHoje, m - 1, d)
      const inicio = new Date(`${hoje}T00:00:00`)
      if (alvo < inicio) alvo = new Date(anoHoje + 1, m - 1, d)
      return {
        cliente_id: c.id, nome: c.nome,
        dias: Math.round((alvo.getTime() - inicio.getTime()) / 86400000),
        data: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`,
      }
    })
    .filter((a: { dias: number }) => a.dias >= 0 && a.dias <= 30)
    .sort((a: { dias: number }, b: { dias: number }) => a.dias - b.dias)

  /* Pistas do motor de regra — a Muse lê, pondera e pode discordar. */
  const oportunidades = await gerarOportunidades(ctx.admin, ctx.userId, { limite: 25 }).catch(() => [])

  return NextResponse.json({
    ok: true,
    hoje,
    mes,
    plano_status: statusEfetivoPlano(meta),
    plano_pedido_em: meta.plano_pedido_em ?? null,
    plano_atual_gerado_em: meta.plano_gerado_em ?? null,
    ativado_no_banco: ativado,
    meta: {
      valor: valorMeta, vendido, restante,
      percentual: valorMeta > 0 ? Math.round((vendido / valorMeta) * 100) : 0,
      dias_no_mes: diasNoMes, dia_de_hoje: diaHoje, dias_restantes: diasRestantes,
      media_diaria_ate_agora: Math.round(vendido / diasPassados),
      media_diaria_necessaria: diasRestantes > 0 ? Math.round(restante / diasRestantes) : null,
      projecao_sem_mudanca: Math.round((vendido / diasPassados) * diasNoMes),
      vendido_ultimos_7d: Math.round(vendido7d),
      vendido_ultimos_30d: Math.round(vendido30d),
      saude_financeira: {
        despesas_fixas_mensais: meta.despesas_fixas_mensais != null ? Number(meta.despesas_fixas_mensais) : null,
        dividas_atuais: meta.dividas_atuais != null ? Number(meta.dividas_atuais) : null,
        capital_de_giro: meta.capital_de_giro != null ? Number(meta.capital_de_giro) : null,
        situacao: meta.situacao_financeira ?? null,
      },
    },
    calendario: {
      datas_comemorativas_proximas: proximasDatas(90),
      aniversarios_proximos_30d: aniversarios,
    },
    estoque: {
      total_pecas_com_estoque: produtos.length,
      encalhados_60d_mais: produtos.filter(p => (p.dias_em_estoque ?? 0) >= 60).length,
      parados_30d_mais: produtos.filter(p => (p.dias_em_estoque ?? 0) >= 30).length,
      novidades_14d: produtos.filter(p => (p.dias_em_estoque ?? 999) <= 14).length,
      produtos: produtos.slice(0, 150),
    },
    clientes,
    pistas_oportunidades: oportunidades.map(o => ({
      cliente_id: o.clienteId, cliente_nome: o.clienteNome, produto_id: o.produtoId,
      produto_nome: o.produtoNome, marca: o.marca, tamanho: o.tamanho, preco: o.preco,
      tipo: o.tipo, score_regra: o.score, motivo_regra: o.motivo, nota_dono: o.nota_dono,
    })),
    como_pensar: [
      'Você é o cérebro do plano: leia a loja como um sócio humano, não siga a regra engessada.',
      'As pistas_oportunidades são só o que o motor de regra enxerga — use, ajuste ou descarte com motivo.',
      'Plano diário vivo: priorize hoje e os próximos dias; conforme entram vendas/dados novos, um plano novo substitui este.',
      'Use o calendário: data comemorativa chegando muda a oferta (presente, antecedência, quem compra pra quem).',
      'Desconto só com sentido (girar parado, meta em risco, data certa) e nunca abaixo do custo — o servidor rejeita.',
      'Mensagem curta e natural, no tom do dono, sem repetir preço já dado e sem soar desesperado.',
      'Devolva no formato de metas.plano (comentario_socio, resumo, dias[]) via POST /api/agente/plano; nasce aguardando aprovação do dono.',
    ],
  })
}

/* Escrita do plano pela Muse, com travas e aguardando aprovação. */
export async function salvarPlanoAgente(ctx: ContextoAgente, corpo: unknown) {
  const entrada = (corpo ?? {}) as { mes?: string; plano?: unknown }
  const mes = /^\d{4}-\d{2}$/.test(entrada.mes ?? '') ? entrada.mes! : mesAtualLoja()
  const hoje = hojeLoja()
  const { meta, error, ativado } = await lerMeta(ctx.admin, ctx.userId, mes)
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  if (!meta) return NextResponse.json({ ok: false, erro: `Sem meta definida pra ${mes}.` }, { status: 404 })
  if (!ativado) return NextResponse.json({ ok: false, erro: MIGRACAO_PLANO }, { status: 503 })

  const { start, end } = rangeMes(mes)
  const [estoqueRes, clientesRes, vendasRes] = await Promise.all([
    ctx.admin.from('estoque')
      .select('id, nome, marca, tamanhos, preco_venda, preco_promocional, preco_custo, status')
      .eq('user_id', ctx.userId).neq('status', 'vendido').limit(1000),
    ctx.admin.from('clientes').select('id, nome, telefone').eq('user_id', ctx.userId).limit(1000),
    ctx.admin.from('vendas').select('valor').eq('user_id', ctx.userId)
      .gte('data_venda', start).lt('data_venda', end),
  ])

  const produtos = new Map<string, { preco_venda: number; preco_custo: number | null; estoque: number; nome: string }>()
  for (const p of (estoqueRes.data ?? []) as EstoqueRow[]) {
    const preco = precoEfetivo(p)
    if (preco == null) continue
    produtos.set(p.id, {
      preco_venda: preco,
      preco_custo: p.preco_custo != null ? Number(p.preco_custo) : null,
      estoque: estoqueTotal(p),
      nome: p.nome + (p.marca ? ` (${p.marca})` : ''),
    })
  }
  const clientes = new Map<string, { nome: string; telefone: string | null }>(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (clientesRes.data ?? []).map((c: any) => [c.id, { nome: c.nome, telefone: c.telefone ?? null }]),
  )

  const resultado = validarPlanoMeta(entrada.plano, { mes, hoje, produtos, clientes })
  if (!resultado.ok) {
    return NextResponse.json({ ok: false, erros: resultado.erros }, { status: 422 })
  }

  const vendido = (vendasRes.data ?? []).reduce((s: number, v: { valor: number }) => s + Number(v.valor), 0)
  const plano = resultado.plano
  /* Resumo é fato do banco, não opinião: recalcula por cima. */
  const valorMeta = Number(meta.valor_meta)
  plano.resumo = {
    ...plano.resumo,
    meta: valorMeta,
    vendido,
    restante: Math.max(0, valorMeta - vendido),
    percentual: valorMeta > 0 ? Math.round((vendido / valorMeta) * 100) : 0,
  }

  const status: PlanoStatus = 'aguardando_aprovacao'
  const { error: erroSalvar } = await ctx.admin.from('metas').update({
    plano,
    plano_gerado_em: new Date().toISOString(),
    plano_vendido_base: vendido,
    plano_status: status,
    plano_aprovado_em: null,
  }).eq('user_id', ctx.userId).eq('mes', mes)
  if (erroSalvar) {
    return NextResponse.json(
      { ok: false, erro: erroSemColunaPlano(erroSalvar) ? MIGRACAO_PLANO : erroSalvar.message },
      { status: erroSemColunaPlano(erroSalvar) ? 503 : 500 },
    )
  }
  await ctx.admin.from('agente_auditoria').insert({
    user_id: ctx.userId, agente: 'claude', acao: 'plano_meta_montado', rascunho_id: null, venda_id: null,
    detalhe: { mes, dias: plano.dias.length, restante: plano.resumo.restante },
  }).then(() => {}, () => {})
  return NextResponse.json({ ok: true, mes, plano_status: status, plano })
}
