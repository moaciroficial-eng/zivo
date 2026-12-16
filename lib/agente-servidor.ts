/* Portinha interna do agente (Muse) — lado servidor.
   Escopo mínimo e fechado: buscar produto/cliente da loja do Moacir,
   criar rascunho de venda, confirmar o rascunho e consultar status.
   Não exclui venda, não mexe em configuração, não lê token de
   WhatsApp e nunca enxerga outra loja: toda query filtra pela loja
   do agente (AGENTE_USER_ID ou, sem ele, o WHATSAPP_USER_ID já
   configurado — precedência em lib/agente-vendas.ts). A gravação da venda é transacional na
   função confirmar_agente_venda (migration 20261212000001); sem a
   migration aplicada, rascunho/confirmação respondem 503 honesto. */

import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { enviarOferta } from '@/lib/agentes/envio'
import { getLoja } from '@/lib/loja'
import { normalizarTelefoneBR, primeiroNome, sendWhatsAppMessage } from '@/lib/whatsapp'
import { audioDoRaw, audioPendente, janela24hAberta, rawComErroTranscricao, rawComTranscricao, validarTranscricao } from '@/lib/audio-transcricao'
import { montarNfcePayload, type FiscalCfg } from '@/lib/fiscal/nfce'
import { ambienteDaLoja, consultarNfce, emitirNfce } from '@/lib/fiscal/focus'
import { ipDaRequisicao, rateLimit } from '@/lib/rate-limit'
import { casaProduto, norm, normTamanho, pontuacaoProduto } from '@/lib/busca-produtos'
import {
  agenteAutorizado, agenteConfigurado, agenteUserId, avisosItens, resumoRascunho,
  totalItens, validarEntradaRascunho,
  type ItemRascunho, type RascunhoEntrada, type RascunhoNormalizado,
} from '@/lib/agente-vendas'
import { erroSemColunaReferencias, parseReferencias } from '@/lib/fotos-referencia'
import {
  classificarMensagem, conversaPendente, envioAutorizado, estadoVendedor,
  rawComEstadoVendedor, type EstadoVendedor,
} from '@/lib/agente-vendedor'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

export function adminAgente(): Admin {
  return createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
}

export type ContextoAgente = { userId: string; admin: Admin }

/* Autenticação + loja explícita + rate limit. Qualquer falha fecha. */
export function autenticarAgente(req: NextRequest): ContextoAgente | NextResponse {
  if (!agenteConfigurado()) {
    return NextResponse.json(
      { ok: false, erro: 'Acesso do agente não configurado no servidor (chave ou loja do agente).' },
      { status: 503 },
    )
  }
  if (!rateLimit(`agente:${ipDaRequisicao(req)}`, 120, 60_000)) {
    return NextResponse.json({ ok: false, erro: 'Muitas chamadas seguidas. Tente de novo em instantes.' }, { status: 429 })
  }
  if (!agenteAutorizado(req.headers.get('authorization'))) {
    return NextResponse.json({ ok: false, erro: 'Chave do agente inválida.' }, { status: 401 })
  }
  return { userId: agenteUserId()!, admin: adminAgente() }
}

export function ehResposta(v: ContextoAgente | NextResponse): v is NextResponse {
  return v instanceof NextResponse
}

const COLUNAS_PRODUTO = 'id, nome, marca, codigo_produto, codigo_barras, cor, categoria, tamanhos, preco_venda, preco_promocional, status'

type ProdutoRow = {
  id: string; nome: string; marca: string | null; codigo_produto: string | null
  codigo_barras: string | null; cor: string | null; categoria: string | null
  tamanhos: { tamanho: string; qtd: number }[] | null
  preco_venda: number | null; preco_promocional: number | null; status: string | null
}

function precoEfetivo(p: ProdutoRow): number | null {
  return p.preco_promocional ?? p.preco_venda ?? null
}

function produtoPublico(p: ProdutoRow) {
  return {
    id: p.id, nome: p.nome, marca: p.marca, referencia: p.codigo_produto,
    codigo_barras: p.codigo_barras, cor: p.cor, categoria: p.categoria,
    preco: precoEfetivo(p), preco_cadastro: p.preco_venda,
    tamanhos: (p.tamanhos ?? []).map(t => ({ tamanho: String(t.tamanho), quantidade: Number(t.qtd) || 0 })),
  }
}

/* Busca produto por referência/código de barras exatos ou por nome
   tolerante (mesma busca da biblioteca do WhatsApp). Só da loja. */
export async function buscarProdutos(admin: Admin, userId: string, q: string) {
  const termo = q.trim()
  if (!termo) return []
  const { data: exatos } = await admin.from('estoque').select(COLUNAS_PRODUTO)
    .eq('user_id', userId).neq('status', 'vendido')
    .or(`codigo_produto.eq.${termo.replace(/[,()]/g, '')},codigo_barras.eq.${termo.replace(/[,()]/g, '')}`)
    .limit(10)
  if (exatos?.length) return (exatos as ProdutoRow[]).map(produtoPublico)

  const { data, error } = await admin.from('estoque').select(COLUNAS_PRODUTO)
    .eq('user_id', userId).neq('status', 'vendido').limit(2000)
  if (error) throw new Error(error.message)
  return ((data ?? []) as ProdutoRow[])
    .map(p => {
      const buscavel = { nome: p.nome, marca: p.marca, cor: p.cor, categoria: p.categoria, tamanhosDisp: (p.tamanhos ?? []).filter(t => Number(t.qtd) > 0).map(t => String(t.tamanho)) }
      const casaRef = !!p.codigo_produto && norm(p.codigo_produto).includes(norm(termo))
      return { p, pontos: (casaProduto(buscavel, termo) ? 10 + pontuacaoProduto(buscavel, termo) : 0) + (casaRef ? 50 : 0) }
    })
    .filter(x => x.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos)
    .slice(0, 20)
    .map(x => produtoPublico(x.p))
}

export async function buscarClientes(admin: Admin, userId: string, q: string) {
  const termo = q.trim()
  if (!termo) return []
  const digitos = termo.replace(/\D/g, '')
  let query = admin.from('clientes').select('id, nome, telefone').eq('user_id', userId).limit(20)
  query = digitos.length >= 8
    ? query.ilike('telefone', `%${digitos.slice(-8)}`)
    : query.ilike('nome', `%${termo.replace(/[%_]/g, '')}%`)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data ?? []
}

async function resolverCliente(admin: Admin, userId: string, e: RascunhoEntrada) {
  if (e.cliente_id) {
    const { data } = await admin.from('clientes').select('id, nome, telefone')
      .eq('user_id', userId).eq('id', e.cliente_id).maybeSingle()
    if (!data) return { erro: 'Cliente não encontrado nesta loja.' }
    return { cliente: data }
  }
  if (e.cliente_telefone) {
    const achados = await buscarClientes(admin, userId, e.cliente_telefone)
    if (achados.length === 1) return { cliente: achados[0] }
    if (achados.length > 1) return { erro: 'Telefone casa com mais de um cliente; confirme qual é.' }
  }
  if (e.cliente_nome?.trim()) {
    const achados = await buscarClientes(admin, userId, e.cliente_nome.trim())
    const exato = achados.filter((c: { nome: string }) => norm(c.nome) === norm(e.cliente_nome!))
    if (exato.length === 1) return { cliente: exato[0] }
    if (achados.length === 1) return { cliente: achados[0] }
    if (achados.length > 1) return { erro: `Nome casa com ${achados.length} clientes; confirme qual é antes de lançar.` }
    /* Cliente novo ainda não cadastrado: rascunho guarda o nome e a
       confirmação cadastra — nunca inventa telefone. */
    return { cliente: { id: null, nome: e.cliente_nome.trim(), telefone: e.cliente_telefone ?? null }, novo: true }
  }
  return { cliente: { id: null, nome: 'Avulso', telefone: null } }
}

async function resolverItens(admin: Admin, userId: string, e: RascunhoEntrada) {
  const itens: ItemRascunho[] = []
  for (const entrada of e.itens) {
    let produto: ProdutoRow | null = null
    if (entrada.estoque_id) {
      const { data } = await admin.from('estoque').select(COLUNAS_PRODUTO)
        .eq('user_id', userId).eq('id', entrada.estoque_id).maybeSingle()
      produto = data
    } else {
      const achados = await buscarProdutos(admin, userId, entrada.referencia ?? entrada.nome ?? '')
      if (achados.length === 0) return { erro: `Produto não encontrado: ${entrada.referencia ?? entrada.nome}.` }
      if (achados.length > 1 && !entrada.referencia) {
        return { erro: `Produto ambíguo (${achados.length} parecidos): ${entrada.nome}. Confirme a referência.`, candidatos: achados.slice(0, 5) }
      }
      const { data } = await admin.from('estoque').select(COLUNAS_PRODUTO)
        .eq('user_id', userId).eq('id', achados[0].id).maybeSingle()
      produto = data
    }
    if (!produto) return { erro: 'Produto não encontrado nesta loja.' }
    if (produto.status === 'vendido') return { erro: `Produto já vendido: ${produto.nome}.` }
    const tamanho = (produto.tamanhos ?? []).find(t => normTamanho(t.tamanho) === normTamanho(entrada.tamanho ?? ''))
    if (!tamanho) {
      return { erro: `Tamanho ${entrada.tamanho} não existe em ${produto.nome}. Tamanhos: ${(produto.tamanhos ?? []).map(t => t.tamanho).join(', ') || 'nenhum'}.` }
    }
    const precoCadastro = precoEfetivo(produto)
    const preco = entrada.preco_unitario ?? precoCadastro
    if (!preco || preco <= 0) return { erro: `Produto sem preço: ${produto.nome}. Informe o preço vendido.` }
    itens.push({
      estoque_id: produto.id, nome: produto.nome, marca: produto.marca,
      referencia: produto.codigo_produto, tamanho: String(tamanho.tamanho),
      quantidade: entrada.quantidade ?? 1, preco_unitario: preco,
      desconto_percentual: entrada.desconto_percentual ?? 0,
      preco_cadastro: precoCadastro, estoque_disponivel: Number(tamanho.qtd) || 0,
    })
  }
  return { itens }
}

function hojeLocal(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
}

const MIGRACAO_PENDENTE = 'Acesso do agente ainda não ativado no banco: aplique a migration 20261212000001_agente_vendas.sql no Supabase.'

export async function criarRascunho(ctx: ContextoAgente, e: RascunhoEntrada) {
  const erros = validarEntradaRascunho(e)
  if (erros.length) return NextResponse.json({ ok: false, erros }, { status: 422 })

  const cli = await resolverCliente(ctx.admin, ctx.userId, e)
  if ('erro' in cli) return NextResponse.json({ ok: false, erro: cli.erro }, { status: 422 })
  const res = await resolverItens(ctx.admin, ctx.userId, e)
  if ('erro' in res) return NextResponse.json({ ok: false, erro: res.erro, candidatos: res.candidatos }, { status: 422 })

  const avisos = avisosItens(res.itens)
  if (cli.novo) avisos.push('Cliente ainda não cadastrado: será cadastrado na confirmação.')
  const normalizado: RascunhoNormalizado = {
    cliente_id: cli.cliente.id, cliente_nome: cli.cliente.nome,
    itens: res.itens, forma_pagamento: e.forma_pagamento as RascunhoNormalizado['forma_pagamento'],
    parcelas: e.forma_pagamento === 'crediario' ? e.parcelas! : null,
    entrada: e.forma_pagamento === 'crediario' ? (e.entrada ?? 0) : 0,
    primeira_parcela: e.forma_pagamento === 'crediario' ? e.primeira_parcela! : null,
    data_venda: e.data_venda ?? hojeLocal(),
    agradecimento_whatsapp: e.agradecimento_whatsapp ?? true,
    nota_fiscal: e.nota_fiscal ?? false,
    cpf_nota: e.cpf_nota?.replace(/\D/g, '') || null,
    observacao: e.observacao?.trim() || null,
    origem: e.origem?.trim() || 'foto-etiquetas',
    total: totalItens(res.itens), avisos,
  }
  if (normalizado.forma_pagamento === 'crediario' && normalizado.entrada >= normalizado.total) {
    return NextResponse.json({ ok: false, erro: 'Entrada do crediário maior ou igual ao total.' }, { status: 422 })
  }
  const resumo = resumoRascunho(normalizado)
  const payload = { ...normalizado, cliente_telefone: cli.cliente.telefone ?? e.cliente_telefone ?? null }

  const { data, error } = await ctx.admin.from('agente_venda_rascunhos').insert({
    user_id: ctx.userId, payload, resumo, avisos,
    chave_idempotencia: e.chave_idempotencia?.trim() || null,
  }).select('id, status, criado_em, expira_em').single()
  if (error) {
    if (error.code === '23505' && e.chave_idempotencia) {
      const { data: existente } = await ctx.admin.from('agente_venda_rascunhos')
        .select('id, status, resumo, avisos, venda_id')
        .eq('user_id', ctx.userId).eq('chave_idempotencia', e.chave_idempotencia.trim()).maybeSingle()
      if (existente) return NextResponse.json({ ok: true, repetido: true, rascunho: existente })
    }
    const pendente = /agente_venda_rascunhos/.test(error.message) && /(does not exist|schema cache)/.test(error.message)
    return NextResponse.json({ ok: false, erro: pendente ? MIGRACAO_PENDENTE : error.message }, { status: pendente ? 503 : 500 })
  }
  await auditar(ctx, 'rascunho_criado', data.id, null, { origem: normalizado.origem, total: normalizado.total })
  return NextResponse.json({ ok: true, rascunho: { ...data, resumo, avisos, total: normalizado.total } })
}

async function auditar(ctx: ContextoAgente, acao: string, rascunhoId: string | null, vendaId: string | null, detalhe: Record<string, unknown>) {
  await ctx.admin.from('agente_auditoria').insert({
    user_id: ctx.userId, agente: 'claude', acao, rascunho_id: rascunhoId, venda_id: vendaId, detalhe,
  }).then(() => {}, () => {})
}

export async function consultarRascunho(ctx: ContextoAgente, id: string) {
  const { data, error } = await ctx.admin.from('agente_venda_rascunhos')
    .select('id, status, resumo, avisos, venda_id, resultado, criado_em, confirmado_em, expira_em')
    .eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ ok: false, erro: MIGRACAO_PENDENTE }, { status: 503 })
  if (!data) return NextResponse.json({ ok: false, erro: 'Rascunho não encontrado nesta loja.' }, { status: 404 })
  return NextResponse.json({ ok: true, rascunho: data })
}

/* Pós-venda depois da transação: agradecimento e nota fiscal.
   Falha aqui NÃO desfaz a venda nem finge sucesso: o resultado fica
   gravado no rascunho e confirmar de novo tenta só o que faltou. */
async function posVenda(ctx: ContextoAgente, rascunhoId: string, vendaId: string, payload: RascunhoNormalizado & { cliente_telefone?: string | null }, resultado: Record<string, unknown>) {
  const saida = { ...resultado }
  if (payload.agradecimento_whatsapp && saida.agradecimento !== 'enviado') {
    saida.agradecimento = await enviarAgradecimento(ctx, payload).catch(err => `falhou: ${err instanceof Error ? err.message : 'erro'}`)
  } else if (!payload.agradecimento_whatsapp) saida.agradecimento = 'desligado'
  if (payload.nota_fiscal && saida.nota_fiscal !== 'autorizado') {
    saida.nota_fiscal = await emitirNota(ctx, vendaId).catch(err => `falhou: ${err instanceof Error ? err.message : 'erro'}`)
  } else if (!payload.nota_fiscal) saida.nota_fiscal = 'desligada'
  await ctx.admin.from('agente_venda_rascunhos').update({ resultado: saida })
    .eq('user_id', ctx.userId).eq('id', rascunhoId)
  return saida
}

async function enviarAgradecimento(ctx: ContextoAgente, payload: RascunhoNormalizado & { cliente_telefone?: string | null }): Promise<string> {
  if (!payload.cliente_id && !payload.cliente_telefone) return 'sem cliente/telefone'
  let contato: { id: string; phone: string; nome: string | null } | null = null
  if (payload.cliente_id) {
    const { data } = await ctx.admin.from('whatsapp_contatos').select('id, phone, nome')
      .eq('user_id', ctx.userId).eq('cliente_id', payload.cliente_id).maybeSingle()
    contato = data
  }
  if (!contato && payload.cliente_telefone) {
    const phone = normalizarTelefoneBR(payload.cliente_telefone)
    const { data } = await ctx.admin.from('whatsapp_contatos').select('id, phone, nome')
      .eq('user_id', ctx.userId).eq('phone', phone).maybeSingle()
    contato = data ?? (await ctx.admin.from('whatsapp_contatos').insert({
      user_id: ctx.userId, phone, nome: payload.cliente_nome, cliente_id: payload.cliente_id,
    }).select('id, phone, nome').single()).data
  }
  if (!contato?.phone) return 'sem telefone'
  const loja = await getLoja(ctx.admin, ctx.userId).catch(() => null)
  const nomeLoja = loja?.nomeLoja || 'a loja'
  const nomeCliente = primeiroNome(contato.nome ?? payload.cliente_nome)
  const r = await enviarOferta(ctx.admin, {
    userId: ctx.userId, contatoId: contato.id, phone: contato.phone,
    texto: `Obrigado pela sua compra${nomeCliente ? `, ${nomeCliente}` : ''}! 🙏\nFoi um prazer te atender.\n\n${nomeLoja}`,
    templateName: 'agradecimento_compra', templateVars: [nomeCliente, nomeLoja], creds: loja?.creds,
  })
  return r.ok ? 'enviado' : `falhou: ${r.erro ?? 'envio'}`
}

async function emitirNota(ctx: ContextoAgente, vendaId: string): Promise<string> {
  const [{ data: venda }, { data: cfg }] = await Promise.all([
    ctx.admin.from('vendas').select('id, cliente_nome, forma_pagamento, produtos, valor, cpf_nota')
      .eq('id', vendaId).eq('user_id', ctx.userId).maybeSingle(),
    ctx.admin.from('loja_config')
      .select('fiscal_ativo, fiscal_ambiente, fiscal_cnpj, fiscal_razao_social, fiscal_ie, fiscal_regime, fiscal_csc, fiscal_csc_id, fiscal_cep, fiscal_logradouro, fiscal_numero, fiscal_bairro, fiscal_municipio, fiscal_uf, fiscal_cod_municipio')
      .eq('user_id', ctx.userId).maybeSingle(),
  ])
  if (!venda) return 'falhou: venda não encontrada'
  if (!cfg?.fiscal_ativo) return 'falhou: emissão fiscal desligada nas configurações'
  const prods = Array.isArray(venda.produtos) ? venda.produtos as { estoque_id?: string }[] : []
  const ids = [...new Set(prods.map(p => p.estoque_id).filter(Boolean))] as string[]
  const estoqueById = new Map<string, { id: string; ncm?: string | null; cfop?: string | null; categoria?: string | null }>()
  if (ids.length) {
    const { data: itens } = await ctx.admin.from('estoque').select('id, ncm, cfop, categoria')
      .eq('user_id', ctx.userId).in('id', ids)
    for (const it of (itens ?? [])) estoqueById.set(it.id, it)
  }
  const amb = ambienteDaLoja(cfg.fiscal_ambiente)
  const ref = `venda-${vendaId}`
  const payload = montarNfcePayload({ ...venda, cliente_cpf: venda.cpf_nota ?? null }, cfg as FiscalCfg, estoqueById)
  let r = await emitirNfce(ref, payload, amb)
  let d = r.data as { status?: string; numero?: string; chave_nfe?: string; caminho_danfe?: string; caminho_xml_nota_fiscal?: string; mensagem_sefaz?: string; erros?: unknown }
  if (r.ok && (!d?.status || d.status === 'processando_autorizacao')) {
    await new Promise(res => setTimeout(res, 2500))
    const c = await consultarNfce(ref, amb)
    if (c.data) { r = c; d = c.data as typeof d }
  }
  const status = d?.status === 'autorizado' ? 'autorizado'
    : (d?.status && d.status !== 'processando_autorizacao') ? 'erro' : 'processando'
  const base = amb === 'producao' ? 'https://api.focusnfe.com.br' : 'https://homologacao.focusnfe.com.br'
  await ctx.admin.from('notas_fiscais').upsert({
    user_id: ctx.userId, venda_id: vendaId, ref, ambiente: amb, status,
    numero: d?.numero ?? null, chave: d?.chave_nfe ?? null,
    url_danfe: d?.caminho_danfe ? `${base}${d.caminho_danfe}` : null,
    url_xml: d?.caminho_xml_nota_fiscal ? `${base}${d.caminho_xml_nota_fiscal}` : null,
    mensagem: d?.mensagem_sefaz ?? (d?.erros ? JSON.stringify(d.erros).slice(0, 500) : null),
    raw: d ?? null, atualizado_em: new Date().toISOString(),
  }, { onConflict: 'user_id,ref' })
  return status === 'autorizado' ? 'autorizado' : `falhou: ${d?.mensagem_sefaz ?? status}`
}

export async function confirmarRascunho(ctx: ContextoAgente, id: string) {
  const { data: rascunho, error: erroLeitura } = await ctx.admin.from('agente_venda_rascunhos')
    .select('id, status, payload, resumo, venda_id, resultado')
    .eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  if (erroLeitura) return NextResponse.json({ ok: false, erro: MIGRACAO_PENDENTE }, { status: 503 })
  if (!rascunho) return NextResponse.json({ ok: false, erro: 'Rascunho não encontrado nesta loja.' }, { status: 404 })

  const { data, error } = await ctx.admin.rpc('confirmar_agente_venda', {
    p_user_id: ctx.userId, p_rascunho_id: id,
  })
  if (error) {
    const pendente = /confirmar_agente_venda/.test(error.message)
    return NextResponse.json(
      { ok: false, erro: pendente ? MIGRACAO_PENDENTE : error.message },
      { status: pendente ? 503 : 422 },
    )
  }
  const vendaId = (data as { venda_id: string }).venda_id
  const repetido = !!(data as { repetido?: boolean }).repetido
  const resultado = await posVenda(ctx, id, vendaId, rascunho.payload, rascunho.resultado ?? {})
  await auditar(ctx, repetido ? 'confirmacao_repetida' : 'venda_confirmada', id, vendaId, { resultado })
  return NextResponse.json({
    ok: true, repetido, venda_id: vendaId, resumo: rascunho.resumo, resultado,
  })
}

/* ── Foto melhorada pela Muse ────────────────────────────────
   A foto nova nasce 'pendente' com a original guardada; o agente
   lista pendentes da própria loja, devolve a tratada (original
   nunca é apagada) ou marca erro. Sem a migration
   20261215000001 no banco, responde 503 honesto.
   Junto da principal podem vir até 2 fotos de referência
   (detalhes/tecido, migration 20261215000002) pra montar a imagem
   final mais real; elas nunca entram sozinhas na fila. Sem essa
   migration, a lista degrada pra fotos_referencia = [] e avisa
   em referencias_ativadas = false, sem quebrar a fila. */

const MIGRACAO_FOTO = 'Foto melhorada ainda não ativada no banco: aplique a migration 20261215000001_foto_melhorada.sql no Supabase.'
const COLUNAS_FOTO = 'id, url, storage_path, modelo, marca, estoque_ids, status_foto, url_original, storage_path_original, melhorada_em, created_at'
const COLUNAS_FOTO_REF = `${COLUNAS_FOTO}, fotos_referencia`
const MAX_FOTO_BYTES = 8 * 1024 * 1024

function fotoSemMigration(erro: { message: string } | null): boolean {
  return !!erro && /(status_foto|url_original|storage_path_original|melhorada_em)/.test(erro.message)
    && /(does not exist|schema cache|column)/.test(erro.message)
}

export async function listarFotosPendentes(ctx: ContextoAgente) {
  const consulta = (colunas: string) => ctx.admin.from('biblioteca_fotos')
    .select(colunas)
    .eq('user_id', ctx.userId).eq('status_foto', 'pendente')
    .order('created_at', { ascending: true }).limit(50)
  let { data, error } = await consulta(COLUNAS_FOTO_REF)
  let referenciasAtivadas = true
  if (erroSemColunaReferencias(error)) {
    referenciasAtivadas = false
    ;({ data, error } = await consulta(COLUNAS_FOTO))
  }
  if (error) {
    return NextResponse.json(
      { ok: false, erro: fotoSemMigration(error) ? MIGRACAO_FOTO : error.message },
      { status: fotoSemMigration(error) ? 503 : 500 },
    )
  }
  const fotos = (data ?? []).map((f: Record<string, unknown>) => ({
    ...f,
    fotos_referencia: parseReferencias(f.fotos_referencia),
  }))
  return NextResponse.json({ ok: true, fotos, referencias_ativadas: referenciasAtivadas })
}

async function fotoDaLoja(ctx: ContextoAgente, id: string) {
  const consulta = (colunas: string) => ctx.admin.from('biblioteca_fotos')
    .select(colunas).eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  let { data, error } = await consulta(COLUNAS_FOTO_REF)
  if (erroSemColunaReferencias(error)) {
    ;({ data, error } = await consulta(COLUNAS_FOTO))
  }
  return { foto: data, error }
}

export async function salvarFotoMelhorada(ctx: ContextoAgente, id: string, req: NextRequest) {
  const { foto, error: erroLeitura } = await fotoDaLoja(ctx, id)
  if (erroLeitura) {
    return NextResponse.json(
      { ok: false, erro: fotoSemMigration(erroLeitura) ? MIGRACAO_FOTO : erroLeitura.message },
      { status: fotoSemMigration(erroLeitura) ? 503 : 500 },
    )
  }
  if (!foto) return NextResponse.json({ ok: false, erro: 'Foto não encontrada nesta loja.' }, { status: 404 })

  let bytes: Buffer
  let contentType = 'image/jpeg'
  const tipo = req.headers.get('content-type') ?? ''
  if (tipo.includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    const arquivo = form?.get('foto')
    if (!(arquivo instanceof File)) {
      return NextResponse.json({ ok: false, erro: 'Envie a imagem no campo "foto".' }, { status: 422 })
    }
    contentType = arquivo.type || contentType
    bytes = Buffer.from(await arquivo.arrayBuffer())
  } else {
    const corpo = await req.json().catch(() => null) as { foto_base64?: string; content_type?: string } | null
    if (!corpo?.foto_base64) {
      return NextResponse.json({ ok: false, erro: 'Envie multipart com campo "foto" ou JSON com "foto_base64".' }, { status: 422 })
    }
    contentType = corpo.content_type || contentType
    bytes = Buffer.from(corpo.foto_base64.replace(/^data:[^;]+;base64,/, ''), 'base64')
  }
  if (!/^image\/(jpeg|png|webp)$/.test(contentType)) {
    return NextResponse.json({ ok: false, erro: 'Formato não aceito: envie JPEG, PNG ou WebP.' }, { status: 422 })
  }
  if (bytes.length === 0 || bytes.length > MAX_FOTO_BYTES) {
    return NextResponse.json({ ok: false, erro: 'Imagem vazia ou maior que 8 MB.' }, { status: 422 })
  }

  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg'
  const path = `${ctx.userId}/melhorada-${id}-${Date.now()}.${ext}`
  const { error: erroUpload } = await ctx.admin.storage.from('biblioteca')
    .upload(path, bytes, { contentType })
  if (erroUpload) return NextResponse.json({ ok: false, erro: erroUpload.message }, { status: 500 })
  const { data: { publicUrl } } = ctx.admin.storage.from('biblioteca').getPublicUrl(path)

  const { data, error } = await ctx.admin.from('biblioteca_fotos').update({
    url: publicUrl,
    storage_path: path,
    url_original: foto.url_original ?? foto.url,
    storage_path_original: foto.storage_path_original ?? foto.storage_path,
    status_foto: 'pronta',
    melhorada_em: new Date().toISOString(),
  }).eq('user_id', ctx.userId).eq('id', id).select(COLUNAS_FOTO).single()
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  const referencias = parseReferencias(foto.fotos_referencia)
  await auditar(ctx, 'foto_melhorada', null, null, {
    foto_id: id, modelo: foto.modelo, referencias: referencias.map(r => r.papel),
  })
  return NextResponse.json({ ok: true, foto: { ...data, fotos_referencia: referencias } })
}

export async function marcarFotoErro(ctx: ContextoAgente, id: string, motivo: string) {
  const { foto, error: erroLeitura } = await fotoDaLoja(ctx, id)
  if (erroLeitura) {
    return NextResponse.json(
      { ok: false, erro: fotoSemMigration(erroLeitura) ? MIGRACAO_FOTO : erroLeitura.message },
      { status: fotoSemMigration(erroLeitura) ? 503 : 500 },
    )
  }
  if (!foto) return NextResponse.json({ ok: false, erro: 'Foto não encontrada nesta loja.' }, { status: 404 })
  const { error } = await ctx.admin.from('biblioteca_fotos')
    .update({ status_foto: 'erro' }).eq('user_id', ctx.userId).eq('id', id)
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  await auditar(ctx, 'foto_melhoria_erro', null, null, { foto_id: id, motivo: motivo.slice(0, 500) })
  return NextResponse.json({ ok: true, foto_id: id, status_foto: 'erro' })
}


/* ── Áudio do cliente: Muse ouve, transcreve e responde ──────────
   Sem IA paga nova: o áudio fica pendente na conversa, a Muse do
   lojista baixa pelo audio_url, transcreve com a inteligência dela
   e devolve o texto. A resposta ao cliente sai pela portinha só com
   a janela de 24h aberta; fora dela, erro honesto (nada de template
   por cima da resposta). Quem aprova o texto é o dono, na conversa
   com a Muse — a portinha só executa. */

const COLUNAS_MSG_AUDIO = 'id, contato_id, direcao, tipo, conteudo, timestamp, raw'

export async function listarAudiosPendentes(ctx: ContextoAgente) {
  const desde = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await ctx.admin.from('whatsapp_mensagens')
    .select(COLUNAS_MSG_AUDIO)
    .eq('user_id', ctx.userId).eq('direcao', 'recebida').in('tipo', ['audio', 'ptt'])
    .gte('timestamp', desde)
    .order('timestamp', { ascending: true }).limit(100)
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  const pendentes = (data ?? []).filter((m: Record<string, unknown>) => audioPendente(m)).slice(0, 20)

  const audios = []
  for (const m of pendentes) {
    const [{ data: contato }, { data: contexto }] = await Promise.all([
      ctx.admin.from('whatsapp_contatos').select('id, nome, phone, cliente_id')
        .eq('user_id', ctx.userId).eq('id', m.contato_id).maybeSingle(),
      ctx.admin.from('whatsapp_mensagens').select('direcao, tipo, conteudo, timestamp, raw')
        .eq('user_id', ctx.userId).eq('contato_id', m.contato_id)
        .order('timestamp', { ascending: false }).limit(10),
    ])
    audios.push({
      id: m.id,
      contato_id: m.contato_id,
      contato_nome: contato?.nome ?? null,
      contato_phone: contato?.phone ?? null,
      cliente_id: contato?.cliente_id ?? null,
      audio_url: audioDoRaw(m.raw).audioUrl ?? null,
      timestamp: m.timestamp,
      /* Últimas mensagens da conversa (mais antiga → mais nova), pra
         Muse entender o áudio no contexto e responder certo. */
      contexto: (contexto ?? []).reverse().map((c: Record<string, unknown>) => ({
        direcao: c.direcao, tipo: c.tipo, timestamp: c.timestamp,
        conteudo: c.tipo === 'audio'
          ? ((audioDoRaw(c.raw).transcricao as string | undefined) ?? '🎵 Áudio (sem transcrição)')
          : c.conteudo,
      })),
    })
  }
  return NextResponse.json({ ok: true, audios })
}

async function mensagemAudioDaLoja(ctx: ContextoAgente, id: string) {
  const { data, error } = await ctx.admin.from('whatsapp_mensagens')
    .select(COLUNAS_MSG_AUDIO)
    .eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  return { msg: data, error }
}

export async function salvarTranscricaoAudio(ctx: ContextoAgente, id: string, corpo: unknown) {
  const v = validarTranscricao((corpo as { transcricao?: unknown } | null)?.transcricao)
  if (!v.ok) return NextResponse.json({ ok: false, erro: v.erro }, { status: 422 })
  const { msg, error } = await mensagemAudioDaLoja(ctx, id)
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  if (!msg || (msg.tipo !== 'audio' && msg.tipo !== 'ptt')) {
    return NextResponse.json({ ok: false, erro: 'Áudio não encontrado nesta loja.' }, { status: 404 })
  }
  const agora = new Date().toISOString()
  const { error: erroUpdate } = await ctx.admin.from('whatsapp_mensagens')
    .update({ conteudo: v.texto, raw: rawComTranscricao(msg.raw, v.texto, agora) })
    .eq('user_id', ctx.userId).eq('id', id)
  if (erroUpdate) return NextResponse.json({ ok: false, erro: erroUpdate.message }, { status: 500 })

  /* Se o áudio ainda é a última mensagem, a lista de conversas mostra
     o que o cliente falou em vez de só "🎵 Áudio". */
  const { data: contato } = await ctx.admin.from('whatsapp_contatos')
    .select('id, ultima_mensagem_at').eq('user_id', ctx.userId).eq('id', msg.contato_id).maybeSingle()
  if (contato && contato.ultima_mensagem_at === msg.timestamp) {
    await ctx.admin.from('whatsapp_contatos')
      .update({ ultima_mensagem: `🎵 ${v.texto.slice(0, 120)}` })
      .eq('user_id', ctx.userId).eq('id', msg.contato_id)
  }
  await auditar(ctx, 'audio_transcrito', null, null, { mensagem_id: id, contato_id: msg.contato_id })
  return NextResponse.json({ ok: true, id, transcricao: v.texto, contato_id: msg.contato_id })
}

export async function marcarAudioErro(ctx: ContextoAgente, id: string, motivo: string) {
  const { msg, error } = await mensagemAudioDaLoja(ctx, id)
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  if (!msg) return NextResponse.json({ ok: false, erro: 'Áudio não encontrado nesta loja.' }, { status: 404 })
  const { error: erroUpdate } = await ctx.admin.from('whatsapp_mensagens')
    .update({ raw: rawComErroTranscricao(msg.raw, motivo || 'não deu pra transcrever', new Date().toISOString()) })
    .eq('user_id', ctx.userId).eq('id', id)
  if (erroUpdate) return NextResponse.json({ ok: false, erro: erroUpdate.message }, { status: 500 })
  await auditar(ctx, 'audio_transcricao_erro', null, null, { mensagem_id: id, motivo: motivo.slice(0, 500) })
  return NextResponse.json({ ok: true, id, transcricao_status: 'erro' })
}

/* ── Agente vendedor: fila de conversas novas ─────────────────────
   A Muse do lojista vigia esta fila: conversa cuja última mensagem
   é do cliente e ninguém respondeu. Cada item já vem classificado
   (básico / venda / precisa do dono / encerrado) com contexto, pra
   Muse atender e vender — ou perguntar ao dono antes, quando é
   reserva, estoque físico ou decisão dele. Nada sai sem regra
   aprovada (trava em responderWhatsappAgente). */

function textoDaMensagem(m: { tipo?: string | null; conteudo?: string | null; raw?: unknown }): string {
  if (m.tipo === 'audio' || m.tipo === 'ptt') {
    const t = audioDoRaw(m.raw).transcricao
    return typeof t === 'string' ? t : ''
  }
  return m.conteudo ?? ''
}

export async function listarWhatsappPendentes(ctx: ContextoAgente) {
  const desde = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
  const { data, error } = await ctx.admin.from('whatsapp_mensagens')
    .select(COLUNAS_MSG_AUDIO)
    .eq('user_id', ctx.userId).gte('timestamp', desde)
    .order('timestamp', { ascending: false }).limit(500)
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })

  /* Última mensagem de cada conversa (primeira vista, ordem desc). */
  const ultimas = new Map<string, Record<string, unknown>>()
  for (const m of (data ?? []) as Record<string, unknown>[]) {
    const cid = String(m.contato_id ?? '')
    if (cid && !ultimas.has(cid)) ultimas.set(cid, m)
  }
  const pendentes = [...ultimas.values()]
    .filter(m => conversaPendente(m as { direcao?: string; raw?: unknown }))
    .slice(0, 20)

  const conversas = []
  for (const m of pendentes) {
    const [{ data: contato }, { data: contexto }] = await Promise.all([
      ctx.admin.from('whatsapp_contatos').select('id, nome, phone, cliente_id')
        .eq('user_id', ctx.userId).eq('id', m.contato_id).maybeSingle(),
      ctx.admin.from('whatsapp_mensagens').select('direcao, tipo, conteudo, timestamp, raw')
        .eq('user_id', ctx.userId).eq('contato_id', m.contato_id)
        .order('timestamp', { ascending: false }).limit(10),
    ])
    const ehAudio = m.tipo === 'audio' || m.tipo === 'ptt'
    const texto = textoDaMensagem(m as { tipo?: string; conteudo?: string; raw?: unknown })
    const transcricaoPendente = ehAudio && !texto
    const classificacao = transcricaoPendente
      ? { tipo: 'venda' as const, precisa_dono: false, motivo: 'áudio sem transcrição — ouvir e transcrever antes de responder', pergunta_pro_dono: null }
      : classificarMensagem(texto)
    const recebidaEm = String(m.timestamp)
    conversas.push({
      mensagem_id: m.id,
      contato_id: m.contato_id,
      contato_nome: contato?.nome ?? null,
      contato_phone: contato?.phone ?? null,
      cliente_id: contato?.cliente_id ?? null,
      tipo_mensagem: m.tipo,
      texto: texto || null,
      audio_url: ehAudio ? (audioDoRaw(m.raw).audioUrl ?? null) : null,
      transcricao_pendente: transcricaoPendente,
      recebida_em: recebidaEm,
      janela_24h_aberta: janela24hAberta(recebidaEm, Date.now()),
      janela_expira_em: new Date(new Date(recebidaEm).getTime() + 24 * 60 * 60 * 1000).toISOString(),
      estado: estadoVendedor(m.raw),
      classificacao,
      contexto: (contexto ?? []).reverse().map((c: Record<string, unknown>) => ({
        direcao: c.direcao, tipo: c.tipo, timestamp: c.timestamp,
        conteudo: (c.tipo === 'audio' || c.tipo === 'ptt')
          ? (textoDaMensagem(c as { tipo?: string; conteudo?: string; raw?: unknown }) || '🎵 Áudio (sem transcrição)')
          : c.conteudo,
      })),
    })
  }
  return NextResponse.json({ ok: true, conversas })
}

/* Muse registra o que fez com a pendência: perguntou ao dono
   (aguardando_dono, não avisa de novo), resolveu ou ignorou
   (sai da fila). Não envia nada ao cliente. */
export async function registrarDecisaoVendedor(ctx: ContextoAgente, id: string, corpo: unknown) {
  const c = (corpo ?? {}) as { acao?: unknown; pergunta?: unknown; nota?: unknown }
  const acao = c.acao as EstadoVendedor
  if (acao !== 'aguardando_dono' && acao !== 'resolvido' && acao !== 'ignorado') {
    return NextResponse.json({ ok: false, erro: 'Ação inválida: aguardando_dono, resolvido ou ignorado.' }, { status: 422 })
  }
  const { data: msg, error } = await ctx.admin.from('whatsapp_mensagens')
    .select(COLUNAS_MSG_AUDIO).eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ ok: false, erro: error.message }, { status: 500 })
  if (!msg) return NextResponse.json({ ok: false, erro: 'Mensagem não encontrada nesta loja.' }, { status: 404 })
  const { error: erroUpdate } = await ctx.admin.from('whatsapp_mensagens')
    .update({
      raw: rawComEstadoVendedor(msg.raw, acao, new Date().toISOString(), {
        pergunta: typeof c.pergunta === 'string' ? c.pergunta : undefined,
        nota: typeof c.nota === 'string' ? c.nota : undefined,
      }),
    })
    .eq('user_id', ctx.userId).eq('id', id)
  if (erroUpdate) return NextResponse.json({ ok: false, erro: erroUpdate.message }, { status: 500 })
  await auditar(ctx, 'agente_vendedor_decisao', null, null, { mensagem_id: id, acao })
  return NextResponse.json({ ok: true, mensagem_id: id, estado: acao })
}

/* Responder o cliente pela portinha. Travas do agente vendedor:
   - só janela de 24h aberta;
   - se a loja já respondeu depois da última mensagem do cliente,
     não responde por cima (409);
   - o que precisa do dono (reserva, desconto fora do cadastro,
     crediário, troca, pagamento, entrega, condicional) só sai com
     regra 'dono_aprovou' — ele viu e deu o sim;
   - sem regra informada vale o fluxo antigo: texto que o dono
     aprovou com a Muse ('dono_aprovou'). */
export async function responderWhatsappAgente(ctx: ContextoAgente, corpo: unknown) {
  const c = (corpo ?? {}) as { contato_id?: unknown; texto?: unknown; regra?: unknown; mensagem_id?: unknown }
  const contatoId = typeof c.contato_id === 'string' ? c.contato_id : ''
  const texto = typeof c.texto === 'string' ? c.texto.trim() : ''
  if (!contatoId || !texto) {
    return NextResponse.json({ ok: false, erro: 'Envie contato_id e texto.' }, { status: 422 })
  }
  if (texto.length > 2000) return NextResponse.json({ ok: false, erro: 'Texto longo demais (máx. 2000).' }, { status: 422 })

  const { data: contato } = await ctx.admin.from('whatsapp_contatos')
    .select('id, nome, phone').eq('user_id', ctx.userId).eq('id', contatoId).maybeSingle()
  if (!contato?.phone) return NextResponse.json({ ok: false, erro: 'Contato não encontrado nesta loja.' }, { status: 404 })

  const { data: recentes } = await ctx.admin.from('whatsapp_mensagens')
    .select(COLUNAS_MSG_AUDIO).eq('user_id', ctx.userId).eq('contato_id', contatoId)
    .order('timestamp', { ascending: false }).limit(20)
  const lista = (recentes ?? []) as Record<string, unknown>[]
  const ultimaRecebida = lista.find(m => m.direcao === 'recebida')
  if (!janela24hAberta(ultimaRecebida?.timestamp as string | undefined, Date.now())) {
    return NextResponse.json(
      { ok: false, erro: 'Janela de 24h fechada: texto livre não pode ser enviado. Avise o dono pra usar template aprovado.' },
      { status: 409 },
    )
  }
  if (typeof c.mensagem_id === 'string' && c.mensagem_id && ultimaRecebida && c.mensagem_id !== ultimaRecebida.id) {
    return NextResponse.json(
      { ok: false, erro: 'A conversa andou desde a pendência (cliente ou loja escreveu de novo). Releia a fila antes de responder.' },
      { status: 409 },
    )
  }
  const jaRespondida = lista.length > 0 && lista[0].direcao === 'enviada'
  const regraInformada = c.regra ?? 'dono_aprovou'
  if (jaRespondida && regraInformada !== 'dono_aprovou') {
    return NextResponse.json(
      { ok: false, erro: 'A loja já respondeu esta conversa. Não responder por cima sem o dono mandar.' },
      { status: 409 },
    )
  }
  const textoCliente = ultimaRecebida
    ? textoDaMensagem(ultimaRecebida as { tipo?: string; conteudo?: string; raw?: unknown }) : ''
  const ehAudioSemTranscricao = !!ultimaRecebida
    && (ultimaRecebida.tipo === 'audio' || ultimaRecebida.tipo === 'ptt') && !textoCliente
  if (ehAudioSemTranscricao && regraInformada !== 'dono_aprovou') {
    return NextResponse.json(
      { ok: false, erro: 'Áudio do cliente ainda sem transcrição: ouça e transcreva antes de responder.' },
      { status: 409 },
    )
  }
  const autorizacao = envioAutorizado(classificarMensagem(textoCliente), regraInformada)
  if (!autorizacao.ok) {
    return NextResponse.json({ ok: false, erro: autorizacao.erro }, { status: 409 })
  }

  const loja = await getLoja(ctx.admin, ctx.userId).catch(() => null)
  let messageId: string | undefined
  try {
    messageId = (await sendWhatsAppMessage({
      phone: contato.phone, message: texto, creds: loja?.creds, userId: ctx.userId,
    })).messageId
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : 'falha no envio' }, { status: 502 })
  }

  const timestamp = new Date().toISOString()
  await ctx.admin.from('whatsapp_mensagens').insert({
    user_id: ctx.userId, contato_id: contatoId, message_id: messageId ?? null,
    direcao: 'enviada', tipo: 'texto', conteudo: texto,
    status: 'enviada', timestamp, raw: { origem: 'muse', regra: autorizacao.regra },
  })
  await ctx.admin.from('whatsapp_contatos')
    .update({ ultima_mensagem: texto, ultima_mensagem_at: timestamp })
    .eq('user_id', ctx.userId).eq('id', contatoId)
  if (ultimaRecebida) {
    await ctx.admin.from('whatsapp_mensagens')
      .update({ raw: rawComEstadoVendedor(ultimaRecebida.raw, 'resolvido', timestamp) })
      .eq('user_id', ctx.userId).eq('id', ultimaRecebida.id)
  }
  await auditar(ctx, 'whatsapp_resposta_muse', null, null, {
    contato_id: contatoId, regra: autorizacao.regra, mensagem_id: ultimaRecebida?.id ?? null,
  })
  return NextResponse.json({ ok: true, contato_id: contatoId, message_id: messageId ?? null, regra: autorizacao.regra })
}
