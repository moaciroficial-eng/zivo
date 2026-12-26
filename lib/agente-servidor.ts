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
import { normalizarTelefoneBR, primeiroNome, sendWhatsAppImage, sendWhatsAppMessage } from '@/lib/whatsapp'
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
  classificarJanelaCliente, conversaPendente, envioAutorizado,
  estadoVendedor, humanoManualRecente, origemMensagem,
  rawComEstadoVendedor, resolverMensagemCitada, type EstadoVendedor,
} from '@/lib/agente-vendedor'
import {
  aberturaPixSegura, comprovanteDaMensagem, estadoPixDoPayload, perguntaConferirPix,
  textoPixConfigurado, travaConfirmacaoPix, validarPixConfig, type PixConfig,
} from '@/lib/agente-pix'
import { contemLink, legendaFotoProduto, validarPedidoFotos } from '@/lib/agente-foto'
import { createHash } from 'node:crypto'
import { lerSegredos } from '@/lib/segredos'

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

/* Foto da biblioteca por produto (estoque_id → url). Uma foto serve
   todos os tamanhos da peça. Só fotos da própria loja. */
async function mapaFotosBiblioteca(admin: Admin, userId: string): Promise<Map<string, string>> {
  const mapa = new Map<string, string>()
  for (let de = 0; ; de += 1000) {
    const { data, error } = await admin.from('biblioteca_fotos')
      .select('url, estoque_ids').eq('user_id', userId).range(de, de + 999)
    if (error) break
    const lote = (data ?? []) as { url: string; estoque_ids: string[] | null }[]
    for (const f of lote) {
      for (const id of (f.estoque_ids ?? [])) if (f.url && !mapa.has(id)) mapa.set(id, f.url)
    }
    if (lote.length < 1000) break
  }
  return mapa
}

function comFoto<T extends { id: string }>(produtos: T[], mapa: Map<string, string>) {
  return produtos.map(p => ({ ...p, foto_url: mapa.get(p.id) ?? null, tem_foto: mapa.has(p.id) }))
}

/* Busca produto por referência/código de barras exatos ou por nome
   tolerante (mesma busca da biblioteca do WhatsApp). Só da loja.
   Devolve também foto_url/tem_foto pra Muse escolher peça com foto
   de verdade (nunca mandar link pro cliente). */
export async function buscarProdutos(admin: Admin, userId: string, q: string) {
  const termo = q.trim()
  if (!termo) return []
  const { data: exatos } = await admin.from('estoque').select(COLUNAS_PRODUTO)
    .eq('user_id', userId).neq('status', 'vendido')
    .or(`codigo_produto.eq.${termo.replace(/[,()]/g, '')},codigo_barras.eq.${termo.replace(/[,()]/g, '')}`)
    .limit(10)
  if (exatos?.length) return comFoto((exatos as ProdutoRow[]).map(produtoPublico), await mapaFotosBiblioteca(admin, userId))

  const { data, error } = await admin.from('estoque').select(COLUNAS_PRODUTO)
    .eq('user_id', userId).neq('status', 'vendido').limit(2000)
  if (error) throw new Error(error.message)
  const achados = ((data ?? []) as ProdutoRow[])
    .map(p => {
      const buscavel = { nome: p.nome, marca: p.marca, cor: p.cor, categoria: p.categoria, tamanhosDisp: (p.tamanhos ?? []).filter(t => Number(t.qtd) > 0).map(t => String(t.tamanho)) }
      const casaRef = !!p.codigo_produto && norm(p.codigo_produto).includes(norm(termo))
      return { p, pontos: (casaProduto(buscavel, termo) ? 10 + pontuacaoProduto(buscavel, termo) : 0) + (casaRef ? 50 : 0) }
    })
    .filter(x => x.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos)
    .slice(0, 20)
    .map(x => produtoPublico(x.p))
  return comFoto(achados, await mapaFotosBiblioteca(admin, userId))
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

  const origem = e.origem?.trim() || (e.contato_id ? 'whatsapp_muse' : 'foto-etiquetas')
  if (origem === 'whatsapp_muse' && !e.contato_id) {
    return NextResponse.json({ ok: false, erro: 'Venda do agente no WhatsApp exige contato_id da conversa.' }, { status: 422 })
  }
  if (e.contato_id) {
    const { data: contatoVenda } = await ctx.admin.from('whatsapp_contatos')
      .select('id').eq('user_id', ctx.userId).eq('id', e.contato_id).maybeSingle()
    if (!contatoVenda) return NextResponse.json({ ok: false, erro: 'Contato da conversa não encontrado nesta loja.' }, { status: 422 })
  }
  /* Desconto/preço abaixo do cadastro em venda do WhatsApp é decisão
     do dono: sem o registro dono_aprovou_desconto, o rascunho nem nasce. */
  const temDescontoNaoCadastro = res.itens.some(i =>
    i.desconto_percentual > 0 || (i.preco_cadastro != null && i.preco_unitario < i.preco_cadastro - 0.005))
  if (origem === 'whatsapp_muse' && temDescontoNaoCadastro && !e.dono_aprovou_desconto) {
    return NextResponse.json({
      ok: false,
      erro: 'Desconto/preço abaixo do cadastro precisa do dono antes: pergunte a ele e, com o sim, crie o rascunho com dono_aprovou_desconto=true.',
    }, { status: 409 })
  }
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
    origem,
    contato_id: e.contato_id ?? null,
    dono_aprovou_desconto: !!e.dono_aprovou_desconto,
    pix_estado: e.forma_pagamento === 'pix' && origem === 'whatsapp_muse' ? 'aguardando_envio_pix' : null,
    total: totalItens(res.itens), avisos,
  }
  if (normalizado.forma_pagamento === 'crediario' && normalizado.entrada >= normalizado.total) {
    return NextResponse.json({ ok: false, erro: 'Entrada do crediário maior ou igual ao total.' }, { status: 422 })
  }
  const resumo = resumoRascunho(normalizado)
  const payload = { ...normalizado, cliente_telefone: cli.cliente.telefone ?? e.cliente_telefone ?? null }

  const linhaBase = {
    user_id: ctx.userId, payload, resumo, avisos,
    chave_idempotencia: e.chave_idempotencia?.trim() || null,
  }
  let { data, error } = await ctx.admin.from('agente_venda_rascunhos').insert({
    ...linhaBase,
    contato_id: normalizado.contato_id, origem: normalizado.origem,
    pix_estado: normalizado.pix_estado,
    pix_valor_esperado: normalizado.forma_pagamento === 'pix' ? normalizado.total : null,
  }).select('id, status, criado_em, expira_em').single()
  if (error && /(contato_id|origem|pix_estado|pix_valor_esperado)/.test(error.message)
      && /(does not exist|schema cache|column)/.test(error.message)) {
    /* Preview compartilha o banco de produção sem a migration: o
       estado do Pix vive no payload e nada quebra. */
    ;({ data, error } = await ctx.admin.from('agente_venda_rascunhos').insert(linhaBase)
      .select('id, status, criado_em, expira_em').single())
  }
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
  await auditar(ctx, 'rascunho_criado', data.id, null, {
    origem: normalizado.origem, contato_id: normalizado.contato_id,
    total: normalizado.total, forma_pagamento: normalizado.forma_pagamento,
    dono_aprovou_desconto: normalizado.dono_aprovou_desconto,
  })
  return NextResponse.json({ ok: true, rascunho: { ...data, resumo, avisos, total: normalizado.total } })
}

async function auditar(ctx: ContextoAgente, acao: string, rascunhoId: string | null, vendaId: string | null, detalhe: Record<string, unknown>) {
  await ctx.admin.from('agente_auditoria').insert({
    user_id: ctx.userId, agente: 'claude', acao, rascunho_id: rascunhoId, venda_id: vendaId, detalhe,
  }).then(() => {}, () => {})
}

export async function consultarRascunho(ctx: ContextoAgente, id: string) {
  const { data, error } = await ctx.admin.from('agente_venda_rascunhos')
    .select('*')
    .eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ ok: false, erro: MIGRACAO_PENDENTE }, { status: 503 })
  if (!data) return NextResponse.json({ ok: false, erro: 'Rascunho não encontrado nesta loja.' }, { status: 404 })
  const payload = (data.payload ?? {}) as Record<string, unknown>
  return NextResponse.json({
    ok: true,
    rascunho: {
      id: data.id, status: data.status, resumo: data.resumo, avisos: data.avisos,
      venda_id: data.venda_id, resultado: data.resultado,
      criado_em: data.criado_em, confirmado_em: data.confirmado_em, expira_em: data.expira_em,
      origem: data.origem ?? payload.origem ?? null,
      contato_id: data.contato_id ?? payload.contato_id ?? null,
      pix_estado: estadoPixDoPayload(payload, data.pix_estado),
      pix_valor_esperado: data.pix_valor_esperado ?? payload.total ?? null,
      pix_valor_lido: data.pix_valor_lido ?? payload.pix_valor_lido ?? null,
      pix_comprovante_mensagem_id: data.pix_comprovante_mensagem_id ?? payload.pix_comprovante_mensagem_id ?? null,
      pix_comprovante_url: data.pix_comprovante_url ?? payload.pix_comprovante_url ?? null,
      pix_dono_conferiu_em: data.pix_dono_conferiu_em ?? payload.pix_dono_conferiu_em ?? null,
    },
  })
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
      .select('fiscal_ativo, fiscal_ambiente, fiscal_cnpj, fiscal_razao_social, fiscal_ie, fiscal_regime, fiscal_csc_id, fiscal_cep, fiscal_logradouro, fiscal_numero, fiscal_bairro, fiscal_municipio, fiscal_uf, fiscal_cod_municipio')
      .eq('user_id', ctx.userId).maybeSingle(),
  ])
  if (!venda) return 'falhou: venda não encontrada'
  if (cfg) (cfg as Record<string, unknown>).fiscal_csc = (await lerSegredos(ctx.admin, ctx.userId)).fiscal_csc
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
  const payload = montarNfcePayload({ ...venda, cliente_cpf: venda.cpf_nota ?? null }, cfg as unknown as FiscalCfg, estoqueById)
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
    .select('*')
    .eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  if (erroLeitura) return NextResponse.json({ ok: false, erro: MIGRACAO_PENDENTE }, { status: 503 })
  if (!rascunho) return NextResponse.json({ ok: false, erro: 'Rascunho não encontrado nesta loja.' }, { status: 404 })

  /* Trava do fechamento Pix: comprovante não confirma venda. Só o
     registro explícito do dono conferindo a conta libera. */
  const travaPix = travaConfirmacaoPix(rascunho.payload, rascunho.pix_estado)
  if (!travaPix.ok && rascunho.status !== 'confirmado') {
    return NextResponse.json({ ok: false, erro: travaPix.erro, pix_estado: travaPix.estado }, { status: 409 })
  }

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
  /* Origem/contato na venda pra mensurar venda da inteligência.
     Tolerante: sem a migration as colunas não existem e ignora. */
  await ctx.admin.from('vendas').update({
    origem: rascunho.payload?.origem ?? rascunho.origem ?? null,
    contato_id: rascunho.payload?.contato_id ?? rascunho.contato_id ?? null,
  }).eq('user_id', ctx.userId).eq('id', vendaId).then(() => {}, () => {})
  const resultado = await posVenda(ctx, id, vendaId, rascunho.payload, rascunho.resultado ?? {})
  await auditar(ctx, repetido ? 'confirmacao_repetida' : 'venda_confirmada', id, vendaId, {
    resultado,
    origem: rascunho.payload?.origem ?? null,
    contato_id: rascunho.payload?.contato_id ?? null,
    pix_comprovante_mensagem_id: rascunho.payload?.pix_comprovante_mensagem_id ?? null,
    pix_dono_conferiu_em: rascunho.payload?.pix_dono_conferiu_em ?? null,
  })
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

const COLUNAS_MSG_AUDIO = 'id, contato_id, direcao, tipo, conteudo, timestamp, raw, message_id'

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

/* Contato com estado de atendimento (Assumir conversa). Tolerante:
   preview compartilha o banco de produção sem a migration — sem as
   colunas, degrada pra modo 'muse' e a fila/tela não quebram. */
async function contatoAtendimento(ctx: ContextoAgente, contatoId: string) {
  const base = 'id, nome, phone, cliente_id'
  let { data, error } = await ctx.admin.from('whatsapp_contatos')
    .select(`${base}, atendimento_modo, atendimento_assumido_em, atendimento_devolvido_em`)
    .eq('user_id', ctx.userId).eq('id', contatoId).maybeSingle()
  let disponivel = true
  if (error && /atendimento_/.test(error.message)) {
    disponivel = false
    ;({ data, error } = await ctx.admin.from('whatsapp_contatos')
      .select(base).eq('user_id', ctx.userId).eq('id', contatoId).maybeSingle())
  }
  if (!data) return null
  return {
    ...data,
    atendimento_modo: data.atendimento_modo === 'humano' ? 'humano' : 'muse',
    atendimento_assumido_em: data.atendimento_assumido_em ?? null,
    atendimento_devolvido_em: data.atendimento_devolvido_em ?? null,
    atendimento_disponivel: disponivel,
  }
}

/* Rascunho Pix aberto desta conversa (estado vive no payload, então
   funciona antes e depois da migration). */
async function rascunhoPixAberto(ctx: ContextoAgente, contatoId: string) {
  const { data } = await ctx.admin.from('agente_venda_rascunhos')
    .select('id, status, payload, resumo, criado_em')
    .eq('user_id', ctx.userId).eq('status', 'aguardando_confirmacao')
    .order('criado_em', { ascending: false }).limit(30)
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    const payload = (r.payload ?? {}) as Record<string, unknown>
    if (payload.contato_id === contatoId && payload.forma_pagamento === 'pix') {
      return { id: r.id as string, payload, estado: estadoPixDoPayload(payload) }
    }
  }
  return null
}

async function lerRascunho(ctx: ContextoAgente, id: string) {
  const { data } = await ctx.admin.from('agente_venda_rascunhos')
    .select('*').eq('user_id', ctx.userId).eq('id', id).maybeSingle()
  return data as Record<string, unknown> | null
}

/* Atualiza estado do Pix no payload e, se a migration já entrou, nas
   colunas. Sem coluna, só payload — nunca quebra. */
async function atualizarRascunhoPix(
  ctx: ContextoAgente, id: string,
  patchPayload: Record<string, unknown>, patchColunas: Record<string, unknown>,
) {
  const atual = await lerRascunho(ctx, id)
  if (!atual) return null
  const payload = { ...((atual.payload ?? {}) as Record<string, unknown>), ...patchPayload }
  let { error } = await ctx.admin.from('agente_venda_rascunhos')
    .update({ payload, ...patchColunas }).eq('user_id', ctx.userId).eq('id', id)
  if (error && /(pix_|contato_id|origem)/.test(error.message)
      && /(does not exist|schema cache|column)/.test(error.message)) {
    ;({ error } = await ctx.admin.from('agente_venda_rascunhos')
      .update({ payload }).eq('user_id', ctx.userId).eq('id', id))
  }
  if (error) throw new Error(error.message)
  return payload
}

async function pixConfigLoja(ctx: ContextoAgente): Promise<PixConfig | null> {
  const { data, error } = await ctx.admin.from('loja_config')
    .select('pix_chave, pix_nome_recebedor, pix_tipo, pix_ativo')
    .eq('user_id', ctx.userId).maybeSingle()
  if (error) return null
  return data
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
    const contatoId = String(m.contato_id)
    const [contato, { data: contextoBruto }, rascunhoPix] = await Promise.all([
      contatoAtendimento(ctx, contatoId),
      ctx.admin.from('whatsapp_mensagens').select('id, direcao, tipo, conteudo, timestamp, raw, message_id')
        .eq('user_id', ctx.userId).eq('contato_id', contatoId)
        .order('timestamp', { ascending: false }).limit(30),
      rascunhoPixAberto(ctx, contatoId),
    ])
    const contextoAsc = [...((contextoBruto ?? []) as Record<string, unknown>[])].reverse()
    /* Janela do cliente desde a última resposta da loja. */
    let idxUltimaLoja = -1
    contextoAsc.forEach((c, i) => { if (c.direcao === 'enviada') idxUltimaLoja = i })
    const janela = contextoAsc.slice(idxUltimaLoja + 1).filter(c => c.direcao === 'recebida')
    const janelaClassificar = (janela.length ? janela : [m]).map(c => ({
      texto: textoDaMensagem(c as { tipo?: string; conteudo?: string; raw?: unknown }),
      tipo: c.tipo as string | null,
    }))
    const contextoFechamento = rascunhoPix?.estado === 'aguardando_comprovante'
      || rascunhoPix?.estado === 'aguardando_dono_conferir_pix'
      || contextoAsc.some(c => c.direcao === 'enviada' && /chave pix/i.test(String(c.conteudo ?? '')))
      || janelaClassificar.some(c => /\b(paguei|comprovante|fiz o pix|mandei o pix)\b/i.test(c.texto))
    const ehAudio = m.tipo === 'audio' || m.tipo === 'ptt'
    const texto = textoDaMensagem(m as { tipo?: string; conteudo?: string; raw?: unknown })
    const transcricaoPendente = janela.some(c =>
      (c.tipo === 'audio' || c.tipo === 'ptt')
      && !textoDaMensagem(c as { tipo?: string; conteudo?: string; raw?: unknown }))
    let classificacao = classificarJanelaCliente(janelaClassificar, { contextoFechamento })
    if (transcricaoPendente && !classificacao.precisa_dono) {
      classificacao = {
        tipo: 'venda', precisa_dono: false, categoria: null,
        motivo: 'áudio sem transcrição — ouvir e transcrever antes de responder', pergunta_pro_dono: null,
      }
    }
    /* Comprovante na janela: expõe URL/tipo/legenda e pergunta pronta
       com valor esperado do rascunho. */
    let comprovante: ReturnType<typeof comprovanteDaMensagem> = null
    let comprovanteMensagemId: string | null = null
    for (const c of [...janela].reverse()) {
      const comp = comprovanteDaMensagem(c as { tipo?: string; conteudo?: string; raw?: unknown })
      if (comp) { comprovante = comp; comprovanteMensagemId = String(c.id); break }
    }
    const totalPix = typeof rascunhoPix?.payload.total === 'number' ? rascunhoPix.payload.total : null
    if (comprovante && contextoFechamento && totalPix != null) {
      classificacao = {
        ...classificacao,
        tipo: 'precisa_dono', precisa_dono: true, categoria: 'comprovante',
        pergunta_pro_dono: perguntaConferirPix(contato?.nome ?? null, totalPix),
      }
    }
    /* Humano no comando: botão Assumir ou mensagem manual recente. */
    /* Citada fora da janela de 30: busca direto pelo wamid. */
    let citadaUltima = resolverMensagemCitada(m.raw, contextoAsc)
    if (citadaUltima && !citadaUltima.encontrada) {
      const { data: externa } = await ctx.admin.from('whatsapp_mensagens')
        .select('id, direcao, tipo, conteudo, timestamp, raw, message_id')
        .eq('user_id', ctx.userId).eq('message_id', citadaUltima.message_id_citado).maybeSingle()
      if (externa) citadaUltima = resolverMensagemCitada(m.raw, [externa])
    }
    const manualRecente = humanoManualRecente(
      contextoAsc as { direcao?: string; raw?: unknown; timestamp?: string }[],
      Date.now(), contato?.atendimento_devolvido_em,
    )
    const humanoNoComando = contato?.atendimento_modo === 'humano' || manualRecente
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
      atendimento_modo: contato?.atendimento_modo ?? 'muse',
      humano_no_comando: humanoNoComando,
      humano_motivo: contato?.atendimento_modo === 'humano'
        ? 'dono assumiu a conversa no botão Assumir — agente parado até devolver pra Muse'
        : manualRecente
          ? 'dono respondeu manualmente nas últimas 12h — agente parado pra não responder por cima'
          : null,
      acao_muse: humanoNoComando ? 'nao_responder_humano_no_comando' : null,
      classificacao,
      /* Cliente citou uma foto/mensagem ("essa"): qual peça é, pra
         responder sobre ela sem reperguntar. */
      mensagem_citada: citadaUltima,
      comprovante_url: comprovante?.url ?? null,
      comprovante_tipo: comprovante?.tipo ?? null,
      comprovante_legenda: comprovante?.legenda ?? null,
      comprovante_mensagem_id: comprovanteMensagemId,
      pix_rascunho: rascunhoPix ? {
        rascunho_id: rascunhoPix.id,
        estado: rascunhoPix.estado,
        valor_esperado: totalPix,
        pergunta_pro_dono: comprovante && totalPix != null
          ? perguntaConferirPix(contato?.nome ?? null, totalPix) : null,
      } : null,
      contexto: contextoAsc.map((c: Record<string, unknown>) => {
        const comp = comprovanteDaMensagem(c as { tipo?: string; conteudo?: string; raw?: unknown })
        return {
          id: c.id,
          direcao: c.direcao, tipo: c.tipo, timestamp: c.timestamp,
          origem: origemMensagem(c as { direcao?: string; raw?: unknown }),
          conteudo: (c.tipo === 'audio' || c.tipo === 'ptt')
            ? (textoDaMensagem(c as { tipo?: string; conteudo?: string; raw?: unknown }) || '🎵 Áudio (sem transcrição)')
            : c.conteudo,
          comprovante_url: comp?.url ?? null,
          comprovante_tipo: comp?.tipo ?? null,
          mensagem_citada: resolverMensagemCitada(c.raw, contextoAsc),
        }
      }),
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
   - humano no comando (botão Assumir ou manual recente 12h): 409,
     agente para na hora até o dono devolver pra Muse;
   - só janela de 24h aberta;
   - classificação pela janela do cliente desde a última resposta da
     loja (desconto em qualquer mensagem da janela trava);
   - o que precisa do dono só sai com 'dono_aprovou';
   - fechamento Pix só com 'pix_configurado' + rascunho válido: o
     servidor injeta chave/recebedor da configuração e valor exato do
     rascunho (Muse não digita chave nem valor);
   - foto de produto: corpo.fotos {busca?, tamanho?, estoque_ids?,
     limite?} envia a FOTO de verdade (imagem com legenda curta),
     buscando no estoque pelo tamanho pedido; link no texto é
     recusado sempre — cliente recebe texto e imagem, nunca URL;
   - sem regra informada vale o fluxo antigo ('dono_aprovou'), ou
     'foto_solicitada' quando o envio é de fotos. */
export async function responderWhatsappAgente(ctx: ContextoAgente, corpo: unknown) {
  const c = (corpo ?? {}) as {
    contato_id?: unknown; texto?: unknown; regra?: unknown
    mensagem_id?: unknown; rascunho_id?: unknown; fotos?: unknown
  }
  const contatoId = typeof c.contato_id === 'string' ? c.contato_id : ''
  const texto = typeof c.texto === 'string' ? c.texto.trim() : ''
  const querFotos = c.fotos != null
  const regraInformada = c.regra ?? (querFotos ? 'foto_solicitada' : 'dono_aprovou')
  if (!contatoId || (!texto && regraInformada !== 'pix_configurado' && !querFotos)) {
    return NextResponse.json({ ok: false, erro: 'Envie contato_id e texto (texto é opcional no Pix e no envio de fotos).' }, { status: 422 })
  }
  if (texto.length > 2000) return NextResponse.json({ ok: false, erro: 'Texto longo demais (máx. 2000).' }, { status: 422 })
  if (texto && contemLink(texto)) {
    return NextResponse.json(
      { ok: false, erro: 'Link não vai pro cliente. Mande texto curto e a foto da peça (corpo.fotos), sem URL.' },
      { status: 422 },
    )
  }
  let pedidoFotos: ReturnType<typeof validarPedidoFotos> | null = null
  if (querFotos) {
    if (regraInformada === 'pix_configurado') {
      return NextResponse.json({ ok: false, erro: 'Foto não combina com fechamento Pix no mesmo envio.' }, { status: 422 })
    }
    pedidoFotos = validarPedidoFotos(c.fotos)
    if (!pedidoFotos.ok) return NextResponse.json({ ok: false, erro: pedidoFotos.erro }, { status: 422 })
  }

  const contato = await contatoAtendimento(ctx, contatoId)
  if (!contato?.phone) return NextResponse.json({ ok: false, erro: 'Contato não encontrado nesta loja.' }, { status: 404 })

  const { data: recentes } = await ctx.admin.from('whatsapp_mensagens')
    .select(COLUNAS_MSG_AUDIO).eq('user_id', ctx.userId).eq('contato_id', contatoId)
    .order('timestamp', { ascending: false }).limit(50)
  const lista = (recentes ?? []) as Record<string, unknown>[]
  const listaAsc = [...lista].reverse()
  const ultimaRecebida = lista.find(m => m.direcao === 'recebida')

  /* Humano assumiu: para na hora, qualquer regra. */
  const manualRecente = humanoManualRecente(
    listaAsc as { direcao?: string; raw?: unknown; timestamp?: string }[],
    Date.now(), contato.atendimento_devolvido_em,
  )
  if (contato.atendimento_modo === 'humano' || manualRecente) {
    return NextResponse.json({
      ok: false,
      erro: contato.atendimento_modo === 'humano'
        ? 'Dono assumiu esta conversa (atendimento manual). Agente parado até ele devolver pra Muse.'
        : 'Dono respondeu manualmente nesta conversa nas últimas 12h. Agente parado pra não responder por cima; ele devolve pra Muse na tela quando quiser.',
      humano_no_comando: true,
    }, { status: 409 })
  }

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
  if (jaRespondida && regraInformada !== 'dono_aprovou' && regraInformada !== 'pix_configurado') {
    return NextResponse.json(
      { ok: false, erro: 'A loja já respondeu esta conversa. Não responder por cima sem o dono mandar.' },
      { status: 409 },
    )
  }

  /* Janela do cliente desde a última resposta da loja. */
  let idxUltimaLoja = -1
  listaAsc.forEach((m, i) => { if (m.direcao === 'enviada') idxUltimaLoja = i })
  const janela = listaAsc.slice(idxUltimaLoja + 1).filter(m => m.direcao === 'recebida')
  const rascunhoAberto = await rascunhoPixAberto(ctx, contatoId)
  const contextoFechamento = rascunhoAberto?.estado === 'aguardando_comprovante'
    || listaAsc.some(m => m.direcao === 'enviada' && /chave pix/i.test(String(m.conteudo ?? '')))
  const classificacao = classificarJanelaCliente(
    (janela.length ? janela : ultimaRecebida ? [ultimaRecebida] : []).map(m => ({
      texto: textoDaMensagem(m as { tipo?: string; conteudo?: string; raw?: unknown }),
      tipo: m.tipo as string | null,
    })),
    { contextoFechamento },
  )
  const audioSemTranscricao = janela.some(m =>
    (m.tipo === 'audio' || m.tipo === 'ptt')
    && !textoDaMensagem(m as { tipo?: string; conteudo?: string; raw?: unknown }))
  if (audioSemTranscricao && regraInformada !== 'dono_aprovou') {
    return NextResponse.json(
      { ok: false, erro: 'Áudio do cliente ainda sem transcrição: ouça e transcreva antes de responder.' },
      { status: 409 },
    )
  }

  let textoFinal = texto
  let rascunhoPixId: string | null = null
  let pixTotal: number | null = null
  if (regraInformada === 'pix_configurado') {
    const abertura = aberturaPixSegura(texto)
    if (!abertura.ok) return NextResponse.json({ ok: false, erro: abertura.erro }, { status: 422 })
    rascunhoPixId = typeof c.rascunho_id === 'string' && c.rascunho_id
      ? c.rascunho_id : rascunhoAberto?.id ?? null
    if (!rascunhoPixId) {
      return NextResponse.json({ ok: false, erro: 'Fechamento Pix exige rascunho_id da venda (crie o rascunho antes de mandar o Pix).' }, { status: 422 })
    }
    const rascunho = await lerRascunho(ctx, rascunhoPixId)
    const payload = (rascunho?.payload ?? {}) as Record<string, unknown>
    if (!rascunho || rascunho.status !== 'aguardando_confirmacao') {
      return NextResponse.json({ ok: false, erro: 'Rascunho não encontrado ou já fechado nesta loja.' }, { status: 404 })
    }
    if (payload.forma_pagamento !== 'pix' || payload.contato_id !== contatoId) {
      return NextResponse.json({ ok: false, erro: 'Rascunho não é uma venda Pix desta conversa.' }, { status: 409 })
    }
    pixTotal = typeof payload.total === 'number' ? payload.total : null
    if (!pixTotal || pixTotal <= 0) {
      return NextResponse.json({ ok: false, erro: 'Total do rascunho inválido pra fechar no Pix.' }, { status: 422 })
    }
    const itens = Array.isArray(payload.itens) ? payload.itens as Record<string, unknown>[] : []
    const descontoNaoAprovado = itens.some(i =>
      Number(i.desconto_percentual ?? 0) > 0
      || (i.preco_cadastro != null && Number(i.preco_unitario) < Number(i.preco_cadastro) - 0.005))
      && !payload.dono_aprovou_desconto
    if (descontoNaoAprovado) {
      return NextResponse.json({
        ok: false,
        erro: 'Rascunho com desconto/preço abaixo do cadastro sem aprovação do dono. Pergunte a ele antes de mandar o Pix.',
      }, { status: 409 })
    }
    const cfg = validarPixConfig(await pixConfigLoja(ctx))
    if (!cfg.ok) return NextResponse.json({ ok: false, erro: cfg.erro }, { status: 409 })
    const autorizacaoPix = envioAutorizado(classificacao, regraInformada, {
      pixRascunhoOk: true,
      pixDescontoAprovado: !!payload.dono_aprovou_desconto,
    })
    if (!autorizacaoPix.ok) return NextResponse.json({ ok: false, erro: autorizacaoPix.erro }, { status: 409 })
    textoFinal = textoPixConfigurado(cfg, pixTotal, texto || null)
  } else {
    const autorizacao = envioAutorizado(classificacao, regraInformada)
    if (!autorizacao.ok) {
      return NextResponse.json({ ok: false, erro: autorizacao.erro }, { status: 409 })
    }
  }

  /* ── Foto de produto de verdade (sem link) ─────────────────────
     Busca no estoque pelo tamanho pedido, só peça com foto na
     biblioteca e estoque naquele tamanho, e envia IMAGEM com
     legenda curta. A URL da foto é só o transporte interno da
     Meta/Z-API — o cliente recebe a imagem, nunca um link. */
  if (pedidoFotos?.ok) {
    const pedido = pedidoFotos.pedido
    type Candidato = ReturnType<typeof produtoPublico> & { foto_url: string | null; tem_foto: boolean }
    let candidatos: Candidato[] = []
    if (pedido.estoqueIds.length) {
      const { data } = await ctx.admin.from('estoque').select(COLUNAS_PRODUTO)
        .eq('user_id', ctx.userId).neq('status', 'vendido').in('id', pedido.estoqueIds)
      const porId = new Map(((data ?? []) as ProdutoRow[]).map(r => [r.id, r]))
      const ordenados = pedido.estoqueIds.map(id => porId.get(id)).filter(Boolean) as ProdutoRow[]
      candidatos = comFoto(ordenados.map(produtoPublico), await mapaFotosBiblioteca(ctx.admin, ctx.userId))
    } else {
      const termo = [pedido.busca, pedido.tamanho].filter(Boolean).join(' ')
      candidatos = await buscarProdutos(ctx.admin, ctx.userId, termo) as Candidato[]
    }
    const tamanhoDe = (p: Candidato) => pedido.tamanho
      ? p.tamanhos.find(t => normTamanho(t.tamanho) === normTamanho(pedido.tamanho!) && t.quantidade > 0)
      : p.tamanhos.find(t => t.quantidade > 0)
    const noTamanho = candidatos.filter(p => !!tamanhoDe(p))
    const escolhidas = noTamanho.filter(p => p.foto_url).slice(0, pedido.limite)
    if (!escolhidas.length) {
      return NextResponse.json({
        ok: false,
        erro: noTamanho.length
          ? `Achei ${noTamanho.length} peça(s)${pedido.tamanho ? ` no tamanho ${pedido.tamanho}` : ''}, mas nenhuma tem foto na biblioteca. Não mando link: avise o dono ou ofereça outra peça com foto.`
          : `Nenhuma peça com estoque${pedido.tamanho ? ` no tamanho ${pedido.tamanho}` : ''} pra essa busca. Confira o tamanho/peça antes de prometer foto.`,
        encontradas: noTamanho.length,
        sem_foto: noTamanho.filter(p => !p.foto_url).length,
      }, { status: 404 })
    }

    const lojaFotos = await getLoja(ctx.admin, ctx.userId).catch(() => null)
    const enviadas: { estoque_id: string; nome: string; tamanho: string | null; preco: number | null; legenda: string; message_id: string | null }[] = []
    let ultimaPreview = ''
    const registrarEnviada = async (tipo: string, conteudo: string, messageId: string | undefined, raw: Record<string, unknown>) => {
      const ts = new Date().toISOString()
      await ctx.admin.from('whatsapp_mensagens').insert({
        user_id: ctx.userId, contato_id: contatoId, message_id: messageId ?? null,
        direcao: 'enviada', tipo, conteudo, status: 'enviada', timestamp: ts, raw,
      })
      ultimaPreview = conteudo
      return ts
    }
    try {
      if (texto) {
        const abertura = await sendWhatsAppMessage({
          phone: contato.phone, message: texto, creds: lojaFotos?.creds, userId: ctx.userId,
        })
        await registrarEnviada('texto', texto, abertura.messageId, { origem: 'muse', regra: regraInformada })
      }
      for (let i = 0; i < escolhidas.length; i++) {
        const p = escolhidas[i]
        const tamanho = tamanhoDe(p)?.tamanho ?? pedido.tamanho
        const legenda = legendaFotoProduto({ nome: p.nome, marca: p.marca, cor: p.cor, tamanho, preco: p.preco })
        const r = await sendWhatsAppImage({
          phone: contato.phone, imageUrl: p.foto_url!, caption: legenda,
          creds: lojaFotos?.creds, userId: ctx.userId,
        })
        await registrarEnviada('imagem', legenda, r.messageId, {
          origem: 'muse', regra: regraInformada, estoque_id: p.id, tamanho,
          image: { imageUrl: p.foto_url, caption: legenda, estoque_id: p.id },
        })
        enviadas.push({
          estoque_id: p.id, nome: p.nome, tamanho: tamanho ?? null,
          preco: p.preco, legenda, message_id: r.messageId ?? null,
        })
        if (i < escolhidas.length - 1) await new Promise(res => setTimeout(res, 700))
      }
    } catch (e) {
      if (!enviadas.length && !ultimaPreview) {
        return NextResponse.json(
          { ok: false, erro: e instanceof Error ? e.message : 'falha no envio da foto' },
          { status: 502 },
        )
      }
      /* Envio parcial: o que saiu fica registrado e a conversa não
         fica pendente; devolve o que foi e o erro do restante. */
      const tsParcial = new Date().toISOString()
      await ctx.admin.from('whatsapp_contatos')
        .update({ ultima_mensagem: ultimaPreview, ultima_mensagem_at: tsParcial })
        .eq('user_id', ctx.userId).eq('id', contatoId)
      if (ultimaRecebida) {
        await ctx.admin.from('whatsapp_mensagens')
          .update({ raw: rawComEstadoVendedor(ultimaRecebida.raw, 'resolvido', tsParcial) })
          .eq('user_id', ctx.userId).eq('id', ultimaRecebida.id)
      }
      await auditar(ctx, 'whatsapp_fotos_muse_parcial', null, null, {
        contato_id: contatoId, regra: regraInformada, enviadas: enviadas.length,
        erro: e instanceof Error ? e.message : 'falha no envio da foto',
      })
      return NextResponse.json({
        ok: false, parcial: true, contato_id: contatoId, regra: regraInformada,
        fotos_enviadas: enviadas,
        erro: `Enviei ${enviadas.length} de ${escolhidas.length} fotos e o restante falhou: ${e instanceof Error ? e.message : 'falha no envio'}`,
      }, { status: 502 })
    }

    const timestampFotos = new Date().toISOString()
    await ctx.admin.from('whatsapp_contatos')
      .update({ ultima_mensagem: ultimaPreview, ultima_mensagem_at: timestampFotos })
      .eq('user_id', ctx.userId).eq('id', contatoId)
    if (ultimaRecebida) {
      await ctx.admin.from('whatsapp_mensagens')
        .update({ raw: rawComEstadoVendedor(ultimaRecebida.raw, 'resolvido', timestampFotos) })
        .eq('user_id', ctx.userId).eq('id', ultimaRecebida.id)
    }
    await auditar(ctx, 'whatsapp_fotos_muse', null, null, {
      contato_id: contatoId, regra: regraInformada,
      mensagem_id: ultimaRecebida?.id ?? null,
      busca: pedido.busca, tamanho: pedido.tamanho,
      estoque_ids: enviadas.map(f => f.estoque_id),
    })
    return NextResponse.json({
      ok: true, contato_id: contatoId, regra: regraInformada,
      fotos_enviadas: enviadas,
      sem_foto: noTamanho.filter(p => !p.foto_url).length,
    })
  }

  const loja = await getLoja(ctx.admin, ctx.userId).catch(() => null)
  let messageId: string | undefined
  try {
    messageId = (await sendWhatsAppMessage({
      phone: contato.phone, message: textoFinal, creds: loja?.creds, userId: ctx.userId,
    })).messageId
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : 'falha no envio' }, { status: 502 })
  }

  const timestamp = new Date().toISOString()
  await ctx.admin.from('whatsapp_mensagens').insert({
    user_id: ctx.userId, contato_id: contatoId, message_id: messageId ?? null,
    direcao: 'enviada', tipo: 'texto', conteudo: textoFinal,
    status: 'enviada', timestamp,
    raw: { origem: 'muse', regra: regraInformada, ...(rascunhoPixId ? { rascunho_id: rascunhoPixId } : {}) },
  })
  await ctx.admin.from('whatsapp_contatos')
    .update({ ultima_mensagem: textoFinal, ultima_mensagem_at: timestamp })
    .eq('user_id', ctx.userId).eq('id', contatoId)
  if (ultimaRecebida) {
    await ctx.admin.from('whatsapp_mensagens')
      .update({ raw: rawComEstadoVendedor(ultimaRecebida.raw, 'resolvido', timestamp) })
      .eq('user_id', ctx.userId).eq('id', ultimaRecebida.id)
  }
  if (rascunhoPixId) {
    await atualizarRascunhoPix(ctx, rascunhoPixId, {
      pix_estado: 'aguardando_comprovante',
      pix_valor_esperado: pixTotal,
      pix_enviado_em: timestamp,
    }, {
      pix_estado: 'aguardando_comprovante',
      pix_valor_esperado: pixTotal,
    }).catch(() => null)
  }
  await auditar(ctx, 'whatsapp_resposta_muse', rascunhoPixId, null, {
    contato_id: contatoId, regra: regraInformada, mensagem_id: ultimaRecebida?.id ?? null,
    ...(rascunhoPixId ? { pix_total: pixTotal, pix_estado: 'aguardando_comprovante' } : {}),
  })
  return NextResponse.json({
    ok: true, contato_id: contatoId, message_id: messageId ?? null, regra: regraInformada,
    ...(rascunhoPixId ? { rascunho_id: rascunhoPixId, pix_estado: 'aguardando_comprovante', pix_total: pixTotal } : {}),
  })
}

/* ── Fechamento Pix: comprovante e conferência do dono ───────────
   Cliente mandou comprovante: Muse lê (valor lido opcional) e
   registra aqui. Isso NÃO confirma venda: só muda o estado pra
   aguardando o dono conferir na conta. Anti-reuso: uma mensagem de
   comprovante só entra numa venda. */
export async function registrarComprovantePix(ctx: ContextoAgente, id: string, corpo: unknown) {
  const c = (corpo ?? {}) as { mensagem_id?: unknown; valor_lido?: unknown }
  const mensagemId = typeof c.mensagem_id === 'string' ? c.mensagem_id : ''
  if (!mensagemId) return NextResponse.json({ ok: false, erro: 'Envie mensagem_id do comprovante.' }, { status: 422 })
  const valorLido = typeof c.valor_lido === 'number' && Number.isFinite(c.valor_lido) && c.valor_lido > 0
    ? Math.round(c.valor_lido * 100) / 100 : null

  const rascunho = await lerRascunho(ctx, id)
  if (!rascunho) return NextResponse.json({ ok: false, erro: 'Rascunho não encontrado nesta loja.' }, { status: 404 })
  const payload = (rascunho.payload ?? {}) as Record<string, unknown>
  if (payload.forma_pagamento !== 'pix' || !payload.contato_id) {
    return NextResponse.json({ ok: false, erro: 'Rascunho não é fechamento Pix do agente no WhatsApp.' }, { status: 409 })
  }
  if (payload.pix_comprovante_mensagem_id === mensagemId) {
    return NextResponse.json({ ok: true, repetido: true, rascunho_id: id, pix_estado: estadoPixDoPayload(payload) })
  }
  const { data: msg } = await ctx.admin.from('whatsapp_mensagens')
    .select(COLUNAS_MSG_AUDIO).eq('user_id', ctx.userId).eq('id', mensagemId).maybeSingle()
  if (!msg || msg.contato_id !== payload.contato_id || msg.direcao !== 'recebida') {
    return NextResponse.json({ ok: false, erro: 'Comprovante não é uma mensagem recebida desta conversa.' }, { status: 422 })
  }
  const comp = comprovanteDaMensagem(msg as { tipo?: string; conteudo?: string; raw?: unknown })
  if (!comp) {
    return NextResponse.json({ ok: false, erro: 'Mensagem não tem imagem/documento de comprovante.' }, { status: 422 })
  }
  const hash = createHash('sha256').update(comp.url).digest('hex')
  /* Anti-reuso: mesmo comprovante (mensagem ou hash) em outro rascunho. */
  const { data: outros } = await ctx.admin.from('agente_venda_rascunhos')
    .select('id, payload').eq('user_id', ctx.userId)
    .order('criado_em', { ascending: false }).limit(100)
  const reusado = ((outros ?? []) as Record<string, unknown>[]).some(r => {
    if (r.id === id) return false
    const p = (r.payload ?? {}) as Record<string, unknown>
    return p.pix_comprovante_mensagem_id === mensagemId || p.pix_comprovante_hash === hash
  })
  if (reusado) {
    return NextResponse.json({ ok: false, erro: 'Este comprovante já foi usado em outra venda. Não reutilizar: peça pro dono conferir.' }, { status: 409 })
  }
  const agora = new Date().toISOString()
  const novoPayload = await atualizarRascunhoPix(ctx, id, {
    pix_estado: 'aguardando_dono_conferir_pix',
    pix_comprovante_mensagem_id: mensagemId,
    pix_comprovante_url: comp.url,
    pix_comprovante_tipo: comp.tipo,
    pix_comprovante_legenda: comp.legenda,
    pix_comprovante_hash: hash,
    pix_comprovante_recebido_em: agora,
    ...(valorLido != null ? { pix_valor_lido: valorLido } : {}),
  }, {
    pix_estado: 'aguardando_dono_conferir_pix',
    pix_comprovante_mensagem_id: mensagemId,
    pix_comprovante_url: comp.url,
    pix_comprovante_hash: hash,
    ...(valorLido != null ? { pix_valor_lido: valorLido } : {}),
  })
  const total = typeof payload.total === 'number' ? payload.total : 0
  await auditar(ctx, 'pix_comprovante_recebido', id, null, {
    contato_id: payload.contato_id, mensagem_id: mensagemId,
    valor_esperado: total, valor_lido: valorLido,
  })
  return NextResponse.json({
    ok: true, rascunho_id: id,
    pix_estado: 'aguardando_dono_conferir_pix',
    comprovante_recebido: true,
    valor_esperado: total, valor_lido: valorLido ?? novoPayload?.pix_valor_lido ?? null,
    pergunta_pro_dono: perguntaConferirPix(
      typeof payload.cliente_nome === 'string' ? payload.cliente_nome : null, total, valorLido),
  })
}

/* Dono conferiu na conta e disse sim no chat com a Muse: só então a
   Muse registra aqui. Sem confirmou=true explícito, nada muda. */
export async function registrarDonoConferiuPix(ctx: ContextoAgente, id: string, corpo: unknown) {
  const c = (corpo ?? {}) as { confirmou?: unknown; valor_lido?: unknown }
  if (c.confirmou !== true) {
    return NextResponse.json({
      ok: false,
      erro: 'Só registre depois do dono conferir a conta e confirmar. Envie confirmou=true com o sim dele.',
    }, { status: 422 })
  }
  const rascunho = await lerRascunho(ctx, id)
  if (!rascunho) return NextResponse.json({ ok: false, erro: 'Rascunho não encontrado nesta loja.' }, { status: 404 })
  const payload = (rascunho.payload ?? {}) as Record<string, unknown>
  const estado = estadoPixDoPayload(payload, rascunho.pix_estado as string | undefined)
  if (estado === 'dono_confirmou_pagamento') {
    return NextResponse.json({ ok: true, repetido: true, rascunho_id: id, pix_estado: estado })
  }
  if (estado !== 'aguardando_comprovante' && estado !== 'aguardando_dono_conferir_pix') {
    return NextResponse.json({
      ok: false,
      erro: `Pix ainda não foi enviado/aguardando comprovante (estado: ${estado ?? 'sem estado'}). Mande o Pix pela regra pix_configurado antes.`,
    }, { status: 409 })
  }
  const valorLido = typeof c.valor_lido === 'number' && Number.isFinite(c.valor_lido) && c.valor_lido > 0
    ? Math.round(c.valor_lido * 100) / 100 : null
  const agora = new Date().toISOString()
  await atualizarRascunhoPix(ctx, id, {
    pix_estado: 'dono_confirmou_pagamento',
    pix_dono_conferiu_em: agora,
    ...(valorLido != null ? { pix_valor_lido: valorLido } : {}),
  }, {
    pix_estado: 'dono_confirmou_pagamento',
    pix_dono_conferiu_em: agora,
    ...(valorLido != null ? { pix_valor_lido: valorLido } : {}),
  })
  await auditar(ctx, 'pix_dono_conferiu_conta', id, null, {
    contato_id: payload.contato_id ?? null,
    valor_esperado: payload.total ?? null, valor_lido: valorLido,
    comprovante_mensagem_id: payload.pix_comprovante_mensagem_id ?? null,
  })
  return NextResponse.json({
    ok: true, rascunho_id: id, pix_estado: 'dono_confirmou_pagamento',
    proximo_passo: 'Confirmar o rascunho pra lançar a venda e baixar o estoque.',
  })
}
