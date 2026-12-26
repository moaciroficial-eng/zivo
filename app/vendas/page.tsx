import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getModo } from '@/lib/modo'
import { dataLoja, hojeLoja } from '@/lib/crediario'
import VendasClient from './VendasClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'Vendas — Terny' }

function calcResumoServer(
  vs: Array<{ id?: string; forma_pagamento: string | null; valor: number }>,
  entradaFormaPorVenda: Record<string, string> = {},
) {
  const r: Record<string, number> = {}
  for (const v of vs) {
    const fp = v.forma_pagamento || ''
    if (!fp) {
      r['outros'] = (r['outros'] || 0) + Number(v.valor)
    } else if (fp.includes('+')) {
      fp.split('+').forEach(p => {
        const [m, amount] = p.split(':')
        const key = m?.startsWith('credito_') ? 'credito' : (m ?? 'outros')
        r[key] = (r[key] || 0) + (parseFloat(amount) || 0)
      })
    } else {
      const formaEntrada = fp === 'crediario' && v.id ? entradaFormaPorVenda[v.id] : null
      const key = formaEntrada ?? (fp.startsWith('credito_') ? 'credito' : fp)
      r[key] = (r[key] || 0) + Number(v.valor)
    }
  }
  return r
}

export default async function VendasPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const today = hojeLoja()
  const d = new Date(today + 'T00:00:00.000Z')
  d.setUTCDate(d.getUTCDate() + 1)
  const tomorrow = d.toISOString().split('T')[0]

  const [{ data: vendas }, clientesRes, { data: estoque }, { data: crediarios }, { data: insights }, { data: fotos }, { data: notas }, { data: cfgFiscal }] = await Promise.all([
    supabase.from('vendas').select('*').eq('user_id', tenantId).order('data_venda', { ascending: false }),
    supabase.from('clientes').select('id, nome, telefone, dependentes, saldo_credito, observacoes, origem_lead').eq('user_id', tenantId).order('nome'),
    supabase.from('estoque').select('id, nome, marca, cor, codigo_barras, codigo_produto, preco_venda, preco_custo, preco_promocional, promocao_valida_until, status, tamanhos')
      .eq('user_id', tenantId).not('status', 'eq', 'vendido').order('nome'),
    supabase.from('crediario').select('*, parcelas_crediario(*)').eq('user_id', tenantId)
      .eq('status', 'aberto').order('created_at', { ascending: false }),
    /* marca principal por cliente — pra sugerir a observação na venda */
    supabase.from('contato_insights').select('cliente_id, marca_principal, fidelidade_marca').eq('user_id', tenantId),
    supabase.from('biblioteca_fotos').select('url, estoque_ids').eq('user_id', tenantId),
    /* cupons/notas já emitidos (pra mostrar status por venda) */
    supabase.from('notas_fiscais').select('venda_id, status, numero, url_danfe, mensagem').eq('user_id', tenantId),
    /* emissão fiscal está ligada? */
    supabase.from('loja_config').select('fiscal_ativo').eq('user_id', tenantId).maybeSingle(),
  ])

  /* Clientes da Nova Venda: se a consulta completa falhar (ex.: coluna de
     migration ainda não aplicada no banco), NÃO pode virar lista vazia em
     silêncio — era isso que fazia a busca só mostrar "Cadastrar". Cai pra
     consulta básica (colunas do schema inicial) e registra o erro. */
  let clientes = clientesRes.data
  if (clientesRes.error || !clientes) {
    console.error('[vendas] consulta completa de clientes falhou, usando básica:', clientesRes.error?.message)
    const basica = await supabase.from('clientes')
      .select('id, nome, telefone, observacoes').eq('user_id', tenantId).order('nome')
    if (basica.error) console.error('[vendas] consulta básica de clientes falhou:', basica.error.message)
    clientes = (basica.data ?? []) as typeof clientes
  }

  /* Mapa venda_id → nota fiscal (cupom) */
  const notasPorVenda: Record<string, { status: string; numero: string | null; url_danfe: string | null; mensagem: string | null }> = {}
  for (const n of (notas ?? []) as { venda_id: string | null; status: string; numero: string | null; url_danfe: string | null; mensagem: string | null }[]) {
    if (n.venda_id) notasPorVenda[n.venda_id] = { status: n.status, numero: n.numero, url_danfe: n.url_danfe, mensagem: n.mensagem }
  }

  /* Mapa produtoId → foto (miniatura na busca de venda) */
  const fotoMap: Record<string, string> = {}
  for (const f of (fotos ?? []) as { url: string; estoque_ids: string[] | null }[]) {
    for (const id of (f.estoque_ids ?? [])) if (!fotoMap[id]) fotoMap[id] = f.url
  }

  /* Mapa cliente_id → marca principal (só quando há afinidade real) */
  const marcaPorCliente: Record<string, string> = {}
  for (const i of (insights ?? []) as { cliente_id: string | null; marca_principal: string | null }[]) {
    if (i.cliente_id && i.marca_principal) marcaPorCliente[i.cliente_id] = i.marca_principal
  }

  /* Mapa cliente_id → origem do lead (live/campanha/organico) -- venda "via
     Terny" é toda venda de um cliente com isso preenchido (vindo da
     qualificação automática do WhatsApp). */
  const origemLeadPorCliente: Record<string, string> = {}
  for (const c of (clientes ?? []) as { id: string; origem_lead?: string | null }[]) {
    if (c.origem_lead) origemLeadPorCliente[c.id] = c.origem_lead
  }

  /* Livro de pagamentos + forma da entrada dos crediários. Antes da
     migration da Fase 1 a tabela/coluna não existe: erro vira lista
     vazia/mapa vazio, sem quebrar a tela (preview = banco real). */
  const [{ data: pagamentosCrediario }, entradaRes] = await Promise.all([
    supabase.from('crediario_pagamentos').select('*').eq('user_id', tenantId)
      .order('data_pagamento', { ascending: false })
      .order('registrado_em', { ascending: false }),
    supabase.from('crediario').select('venda_id, forma_entrada')
      .eq('user_id', tenantId).not('forma_entrada', 'is', null),
  ])
  const entradaFormaPorVenda: Record<string, string> = {}
  for (const c of (entradaRes.data ?? []) as { venda_id: string | null; forma_entrada: string | null }[]) {
    if (c.venda_id && c.forma_entrada) entradaFormaPorVenda[c.venda_id] = c.forma_entrada
  }

  let { data: caixaAtual } = await supabase.from('caixas')
    .select('*').eq('user_id', tenantId).eq('status', 'aberto').maybeSingle()

  // Auto-fecha caixa de dia anterior que ficou aberto
  if (caixaAtual && dataLoja(caixaAtual.data_abertura) !== today) {
    const vendasDoCaixa = (vendas ?? []).filter(v => v.caixa_id === caixaAtual!.id)
    const totalVendas = vendasDoCaixa.reduce((s, v) => s + Number(v.valor), 0)
    const resumo = calcResumoServer(vendasDoCaixa, entradaFormaPorVenda)
    const valorEsperado = Number(caixaAtual.troco_inicial) + (resumo['dinheiro'] || 0)
    await supabase.from('caixas').update({
      data_fechamento: new Date().toISOString(),
      total_vendas: totalVendas,
      resumo_pagamentos: resumo,
      valor_esperado: valorEsperado,
      status: 'fechado',
    }).eq('id', caixaAtual.id)
    caixaAtual = null
  }

  // Auto-abre caixa do dia se ainda não existe nenhum (aberto ou fechado) hoje
  if (!caixaAtual) {
    const { data: caixasHoje } = await supabase.from('caixas')
      .select('id').eq('user_id', tenantId)
      .gte('data_abertura', `${today}T00:00:00-03:00`).lt('data_abertura', `${tomorrow}T00:00:00-03:00`)
      .limit(1)

    if (!caixasHoje?.length) {
      const { data: novoCaixa } = await supabase.from('caixas').insert({
        user_id: tenantId,
        troco_inicial: 0,
        status: 'aberto',
      }).select().single()
      caixaAtual = novoCaixa
    }
  }

  const { data: historicoCaixas } = await supabase.from('caixas').select('*')
    .eq('user_id', tenantId).eq('status', 'fechado')
    .order('data_fechamento', { ascending: false }).limit(20)

  // Modo funcionária: só mostra vendas do mês atual (esconde meses anteriores)
  // e não mostra o histórico de caixas fechados.
  const modo = await getModo()
  const inicioMes = `${today.slice(0, 7)}-01`
  const vendasVisiveis = modo === 'funcionaria'
    ? (vendas ?? []).filter(v => String(v.data_venda) >= inicioMes)
    : (vendas ?? [])

  return (
    <VendasClient
      user={{ id: tenantId, email: user.email ?? '' }}
      initialVendas={vendasVisiveis}
      clientes={clientes ?? []}
      estoqueItems={estoque ?? []}
      caixaAtual={caixaAtual ?? null}
      historicoCaixas={modo === 'funcionaria' ? [] : (historicoCaixas ?? [])}
      initialCrediarios={crediarios ?? []}
      initialPagamentosCrediario={pagamentosCrediario ?? []}
      entradaFormaPorVenda={entradaFormaPorVenda}
      marcaPorCliente={marcaPorCliente}
      origemLeadPorCliente={origemLeadPorCliente}
      fotoMap={fotoMap}
      modo={modo}
      fiscalAtivo={!!cfgFiscal?.fiscal_ativo}
      notasFiscais={notasPorVenda}
    />
  )
}
