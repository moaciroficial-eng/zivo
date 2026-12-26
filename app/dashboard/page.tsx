import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getModo } from '@/lib/modo'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { verificarAcessoLoja } from '@/lib/assinatura'
import { lerSegredos } from '@/lib/segredos'
import DashboardClient from './DashboardClient'
import { gerarOportunidades } from '@/lib/inteligencia/oportunidades'
import { construirCopyOportunidadesComIA, construirCopyOportunidades } from '@/lib/inteligencia/copy'

export const metadata: Metadata = { title: 'Dashboard — Terny' }

// teto de segurança pro bloco de oportunidades do Painel: nunca espera além
// disso, mesmo que a geração de nome amigável (IA) ou a consulta engasguem —
// cai no fallback em vez de travar a página inteira (era a causa do
// /dashboard "congelar" às vezes).
function comTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms)
    p.then(v => { clearTimeout(t); resolve(v) }).catch(() => { clearTimeout(t); resolve(fallback) })
  })
}

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  /* Contexto de tenant (funcionário vê a loja do dono) + enforcement
     de billing: assinatura inativa além da carência cai pra tela de
     assinatura. Loja fundadora/isenta nunca é redirecionada. */
  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id
  const acesso = await verificarAcessoLoja(adminClient(), tenantId, { isentoContexto: ctx?.isento })
  if (acesso.bloqueado) redirect('/assinatura?bloqueado=1')
  const segredos = await lerSegredos(adminClient(), tenantId)

  const now     = new Date()
  const year    = now.getUTCFullYear()
  const month   = now.getUTCMonth() + 1
  const mes     = `${year}-${String(month).padStart(2, '0')}`
  const mesStart = `${mes}-01`
  const nextMonth = month === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(month + 1).padStart(2, '0')}-01`

  const [
    { data: todasVendas },
    { data: vendasMes },
    { data: estoqueItems },
    { data: metaRow },
    { count: clientesCount },
    { count: marcasCount },
    { data: cfg },
  ] = await Promise.all([
    supabase.from('vendas').select('valor').eq('user_id', tenantId),
    supabase.from('vendas').select('valor, data_venda, produtos, cliente_id').eq('user_id', tenantId)
      .gte('data_venda', mesStart).lt('data_venda', nextMonth),
    supabase.from('estoque').select('nome, marca, preco_custo').eq('user_id', tenantId),
    supabase.from('metas').select('*').eq('user_id', tenantId).eq('mes', mes).maybeSingle(),
    supabase.from('clientes').select('id', { count: 'exact', head: true }).eq('user_id', tenantId),
    supabase.from('marcas').select('id', { count: 'exact', head: true }).eq('user_id', tenantId),
    supabase.from('loja_config').select('nome_loja, meta_phone_number_id').eq('user_id', tenantId).maybeSingle(),
  ])

  /* "Vendido pelo Terny este mês" -- vendas do mês de clientes com origem_lead
     preenchida (vieram da qualificação automática do WhatsApp). */
  const { data: clientesTerny } = await supabase.from('clientes').select('id').eq('user_id', tenantId).not('origem_lead', 'is', null)
  const idsTerny = new Set((clientesTerny ?? []).map(c => c.id))
  const vendidoTernyMes = (vendasMes ?? [])
    .filter(v => v.cliente_id && idsTerny.has(v.cliente_id))
    .reduce((s, v) => s + Number(v.valor), 0)

  /* Estado do setup (partida a frio) — pro widget "Primeiros passos" */
  const setup = {
    loja:     !!cfg?.nome_loja,
    clientes: (clientesCount ?? 0) > 0,
    estoque:  (estoqueItems?.length ?? 0) > 0,
    marcas:   (marcasCount ?? 0) > 0,
    whatsapp: !!(cfg?.meta_phone_number_id && segredos.meta_access_token),
    meta:     !!metaRow,
  }

  const totalReceita = (todasVendas ?? []).reduce((s, v) => s + Number(v.valor), 0)
  const vendidoMes   = (vendasMes   ?? []).reduce((s, v) => s + Number(v.valor), 0)
  const totalVendas  = vendasMes?.length ?? 0   // contagem de vendas DO MÊS (não o total histórico)

  // Mapa de custo por nome do produto (nome exibido no formulário de venda)
  const custoPorNome: Record<string, number> = {}
  for (const item of estoqueItems ?? []) {
    if (item.preco_custo == null) continue
    const nomeExibido = item.nome + (item.marca ? ` (${item.marca})` : '')
    custoPorNome[nomeExibido] = item.preco_custo
    custoPorNome[item.nome]   = item.preco_custo
  }

  // Lucro do mês: usa preco_custo salvo na venda ou faz lookup no estoque pelo nome
  type ProdVenda = { nome?: string; qtd?: number; preco_unitario?: number; desconto?: number; preco_custo?: number }
  let custoProdutosMes = 0
  let itensComCusto = 0
  let itensSemCusto = 0
  for (const v of vendasMes ?? []) {
    const prods = (Array.isArray(v.produtos) ? v.produtos : []) as ProdVenda[]
    for (const p of prods) {
      const qtd = p.qtd ?? 1
      const custo = p.preco_custo ?? (p.nome ? custoPorNome[p.nome] : undefined)
      if (custo != null) {
        custoProdutosMes += custo * qtd
        itensComCusto++
      } else {
        itensSemCusto++
      }
    }
  }
  const lucroMes = itensComCusto > 0 ? vendidoMes - custoProdutosMes : null

  // Aggregate daily sales for chart
  const dailyMap: Record<number, number> = {}
  for (const v of vendasMes ?? []) {
    const day = parseInt((v.data_venda as string).slice(8, 10))
    dailyMap[day] = (dailyMap[day] ?? 0) + Number(v.valor)
  }
  const vendasPorDia = Object.entries(dailyMap).map(([day, valor]) => ({ day: Number(day), valor }))

  const modo = await getModo()
  const restrito = modo === 'funcionaria'

  /* Clientes para responder — o que a IA escalou pro dono (fotos, pagamento…)
     + as 5 melhores oportunidades do dia (mesmo motor/copy do /ia — "Quem
     chamar hoje", pra não precisar abrir a aba escondida pra ver). */
  const [{ data: escalacoesRaw }, oportunidadesRaw] = await Promise.all([
    supabase
      .from('atendimento_escalacoes')
      .select('id, pergunta, created_at, updated_at, contato:whatsapp_contatos(id, nome, phone)')
      .eq('user_id', tenantId)
      .eq('status', 'pendente')
      .order('updated_at', { ascending: false })
      .limit(30),
    comTimeout(gerarOportunidades(supabase, tenantId, { limite: 5 }), 3000, []),
  ])
  const oportunidadesHoje = await comTimeout(
    construirCopyOportunidadesComIA(supabase, oportunidadesRaw),
    3000,
    construirCopyOportunidades(oportunidadesRaw),
  )

  const paraResponder = (escalacoesRaw ?? []).map(e => {
    const c = (Array.isArray(e.contato) ? e.contato[0] : e.contato) as { id: string; nome: string | null; phone: string | null } | null
    return {
      id: e.id as string,
      pergunta: e.pergunta as string,
      quando: (e.updated_at ?? e.created_at) as string,
      contatoId: c?.id ?? null,
      nome: c?.nome ?? 'Cliente',
    }
  })

  return (
    <DashboardClient
      paraResponder={paraResponder}
      user={{ id: user.id, email: user.email ?? '' }}
      mes={mes}
      totalReceita={totalReceita}
      totalVendas={totalVendas}
      vendidoMes={vendidoMes}
      vendidoTernyMes={vendidoTernyMes}
      lucroMes={restrito ? null : lucroMes}
      lucroParcial={itensSemCusto > 0}
      metaInicial={metaRow ?? null}
      vendasPorDia={vendasPorDia}
      setup={setup}
      modo={modo}
      oportunidadesHoje={oportunidadesHoje}
    />
  )
}
