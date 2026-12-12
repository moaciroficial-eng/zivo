import Anthropic from '@anthropic-ai/sdk'
import { mensagemErroIA } from '@/lib/ia-erro'
import { calcularPerfis } from '@/lib/inteligencia/motor'
import { clienteServeProduto } from '@/lib/tamanhos'

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

/* ══════════════════════════════════════════════════════════════
   ESPECIALISTA EM MARKETING & VENDAS — gera campanhas por ocasião

   Cruza calendário × comportamento × estoque e produz uma campanha
   pronta: público-alvo (critério que o CÓDIGO resolve, sem o modelo
   enumerar IDs), mensagem persuasiva e produtos em destaque.
   ══════════════════════════════════════════════════════════════ */

type CriterioPublico =
  | 'compraram_presente_ocasiao'  // compraram presente nessa data ano passado
  | 'ativos'                      // compraram nos últimos 90 dias
  | 'homens' | 'mulheres'
  | 'todos'

export type PropostaCampanha = {
  ok: boolean
  erro?: string
  titulo: string
  objetivo: string
  publico_descricao: string
  publico_criterio: CriterioPublico
  mensagem: string          // usa {nome} pro primeiro nome
  produtos_destaque: string[]
  dica: string
}

/* Datas comemorativas com público padrão sugerido */
const OCASIOES: Record<string, { nome: string; janela: [number, number][] }> = {
  dia_dos_pais:      { nome: 'Dia dos Pais',      janela: [[8, 1], [8, 14]] },
  dia_das_maes:      { nome: 'Dia das Mães',      janela: [[5, 1], [5, 14]] },
  dia_dos_namorados: { nome: 'Dia dos Namorados', janela: [[6, 1], [6, 12]] },
  dia_das_criancas:  { nome: 'Dia das Crianças',  janela: [[10, 1], [10, 12]] },
  black_friday:      { nome: 'Black Friday',      janela: [[11, 20], [11, 30]] },
  natal:             { nome: 'Natal',             janela: [[12, 10], [12, 24]] },
}

function diasEntre(a: string | Date, b: string | Date) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function gerarCampanhaOcasiao(admin: any, userId: string, ocasiaoKey: string): Promise<PropostaCampanha> {
  const oc = OCASIOES[ocasiaoKey]
  const vazio = { ok: false, titulo: '', objetivo: '', publico_descricao: '', publico_criterio: 'ativos' as CriterioPublico, mensagem: '', produtos_destaque: [], dica: '' }
  if (!oc) return { ...vazio, erro: 'Ocasião não reconhecida' }

  const agora = new Date()

  const [{ data: vendas }, { data: estoque }, { data: clientes }, { data: config }] = await Promise.all([
    admin.from('vendas').select('cliente_id, valor, data_venda, forma_pagamento, presente, produtos, created_at')
      .eq('user_id', userId).order('data_venda', { ascending: true }).limit(3000),
    admin.from('estoque').select('id, nome, marca, categoria, tamanhos, preco_venda, genero, data_entrada')
      .eq('user_id', userId).limit(5000),
    admin.from('clientes').select('id, nome, telefone, genero, data_nascimento, tamanho_camiseta, tamanho_calca, tamanho_tenis')
      .eq('user_id', userId).limit(1000),
    admin.from('loja_config').select('nome_loja, anotacoes_dono').eq('user_id', userId).maybeSingle(),
  ])

  const perfis = calcularPerfis(vendas ?? [], clientes ?? [], estoque ?? [])
  const nomeLoja = config?.nome_loja ?? 'a loja'
  const anotacoesDono = (config?.anotacoes_dono ?? '').trim()

  /* Quando é a próxima ocorrência da data */
  let inicio = new Date(agora.getFullYear(), oc.janela[0][0] - 1, oc.janela[0][1])
  const fim = new Date(agora.getFullYear(), oc.janela[1][0] - 1, oc.janela[1][1])
  if (fim < agora) inicio = new Date(agora.getFullYear() + 1, oc.janela[0][0] - 1, oc.janela[0][1])
  const diasAte = Math.max(0, diasEntre(agora, inicio))
  const anoJanela = inicio.getFullYear() - 1
  const ini = `${anoJanela}-${String(oc.janela[0][0]).padStart(2, '0')}-${String(oc.janela[0][1]).padStart(2, '0')}`
  const fimStr = `${anoJanela}-${String(oc.janela[1][0]).padStart(2, '0')}-${String(oc.janela[1][1]).padStart(2, '0')}`

  /* Quem comprou nessa janela ano passado (presente ou não) */
  const datasPorCliente = new Map<string, string[]>()
  for (const v of (vendas ?? []) as { cliente_id: string | null; data_venda: string }[]) {
    if (!v.cliente_id || !v.data_venda) continue
    if (!datasPorCliente.has(v.cliente_id)) datasPorCliente.set(v.cliente_id, [])
    datasPorCliente.get(v.cliente_id)!.push(v.data_venda)
  }
  const compraramAnoPassado = perfis.filter(p =>
    (datasPorCliente.get(p.clienteId) ?? []).some(d => d >= ini && d <= fimStr)
  )

  /* Estoque relevante: pra Dia dos Pais, pri오riza masculino */
  type Tam = { tamanho: string; qtd: number }
  const foco = ocasiaoKey === 'dia_dos_pais' ? 'M'
    : ocasiaoKey === 'dia_das_maes' ? 'F'
    : null
  const emEstoque = (estoque ?? []).filter((e: { tamanhos: Tam[] | null; genero: string | null }) =>
    (e.tamanhos ?? []).some(t => t.qtd > 0) && (!foco || !e.genero || e.genero === foco || e.genero === 'U')
  )
  const produtosStr = emEstoque.slice(0, 40).map((e: { nome: string; marca: string | null; preco_venda: number | null }) =>
    `${e.nome}${e.marca ? ` (${e.marca})` : ''} R$${Number(e.preco_venda ?? 0).toFixed(0)}`
  ).join('\n')

  const clientesStr = perfis.slice(0, 80).map(p => {
    const comprou = (datasPorCliente.get(p.clienteId) ?? []).some(d => d >= ini && d <= fimStr)
    return `${p.nome} | ${p.temperatura} | ${p.qtdCompras}x | marcas: ${p.marcasTop.map(m => m.marca).join(',') || '—'}${comprou ? ' | COMPROU-NESSA-DATA-ANO-PASSADO' : ''}`
  }).join('\n')

  const prompt = `Você é especialista sênior em marketing e vendas de varejo de moda, trabalhando para ${nomeLoja}.
Crie uma campanha de WhatsApp para ${oc.nome}, que acontece em ${diasAte} dias.

CONTEXTO DA LOJA:
- ${compraramAnoPassado.length} cliente(s) compraram nessa mesma data no ano passado
- ${perfis.length} clientes com histórico
${anotacoesDono ? `\nANOTAÇÕES DO DONO (como está o negócio, escrito por ele — leve a sério, principalmente se o mês está fraco):\n"""${anotacoesDono.slice(0, 1200)}"""` : ''}

CLIENTES (nome | temperatura | compras | marcas | comprou nessa data ano passado?):
${clientesStr || '(poucos dados)'}

ESTOQUE DISPONÍVEL${foco === 'M' ? ' (foco masculino p/ presente de pai)' : foco === 'F' ? ' (foco feminino)' : ''}:
${produtosStr || '(sem estoque relevante)'}

Monte a campanha. REGRAS:
1. A mensagem de WhatsApp deve ser curta, calorosa, brasileira, com 1 gancho de urgência (a data chegando) e 1 chamada pra ação ("passa aqui", "posso te mostrar"). Use {nome} para o primeiro nome do cliente. Assine como ${nomeLoja}.
2. Escolha o público pelo CRITÉRIO que faz mais sentido (não liste nomes):
   - "compraram_presente_ocasiao": quem já comprou nessa data antes (maior taxa de conversão)
   - "ativos": quem comprou nos últimos 90 dias
   - "homens" ou "mulheres": por gênero
   - "todos": toda a base com WhatsApp
3. Sugira 3-5 produtos em destaque do estoque acima (presentes ideais pra ocasião).
4. Dê 1 dica de timing/execução.

Responda SOMENTE JSON:
{"titulo":"nome da campanha","objetivo":"o que ela busca","publico_descricao":"quem vai receber e por quê","publico_criterio":"compraram_presente_ocasiao|ativos|homens|mulheres|todos","mensagem":"texto com {nome}","produtos_destaque":["..."],"dica":"..."}`

  let res
  try {
    res = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1200,
      messages: [{ role: 'user', content: prompt }],
    })
  } catch (e) {
    console.error('[inteligencia/campanhas] IA falhou:', e)
    return { ...vazio, erro: mensagemErroIA(e) }
  }

  const text = (res.content[0] as { text: string }).text
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return { ...vazio, erro: 'IA não retornou JSON' }
  try {
    const p = JSON.parse(m[0])
    return {
      ok: true,
      titulo: p.titulo ?? `Campanha ${oc.nome}`,
      objetivo: p.objetivo ?? '',
      publico_descricao: p.publico_descricao ?? '',
      publico_criterio: p.publico_criterio ?? 'ativos',
      mensagem: p.mensagem ?? '',
      produtos_destaque: Array.isArray(p.produtos_destaque) ? p.produtos_destaque : [],
      dica: p.dica ?? '',
    }
  } catch {
    return { ...vazio, erro: 'JSON inválido' }
  }
}

/* ══════════════════════════════════════════════════════════════
   CASAR CLIENTES POR TAMANHO — o coração do "zera a grade"

   Dado os tamanhos que o dono QUER vender (ex: só G e GG), devolve só
   os clientes que VESTEM esses tamanhos (com equivalência número↔letra)
   — nunca sugere quem usa um tamanho que ele não vai vender. Se marcar
   uma marca, prioriza quem tem afinidade com ela (observação/histórico).
   ══════════════════════════════════════════════════════════════ */
export type ClienteCasado = {
  id: string
  nome: string
  telefone: string | null
  tamanhos: string[]        // os tamanhos do cliente que casaram com a oferta
  afinidadeMarca: boolean   // observação/insight indica a marca da oferta
  motivo: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function casarClientesPorTamanho(
  admin: any,
  userId: string,
  tamanhosOferta: string[],
  marca?: string | null,
  genero?: string | null,   // 'M' | 'F' — produto masculino não vai pra mulher e vice-versa
): Promise<ClienteCasado[]> {
  const tams = (tamanhosOferta ?? []).map(t => String(t).trim()).filter(Boolean)
  if (tams.length === 0) return []

  /* Gênero do produto: 'M'/'F' filtra; 'U'/null/qualquer outro = sem filtro */
  const g = String(genero ?? '').trim().toUpperCase().charAt(0)
  const generoOferta = g === 'M' || g === 'F' ? g : null

  const [{ data: clientes }, { data: insights }] = await Promise.all([
    admin.from('clientes')
      .select('id, nome, telefone, genero, tamanho_camiseta, tamanho_calca, tamanho_tenis, observacoes')
      .eq('user_id', userId).limit(3000),
    admin.from('contato_insights')
      .select('cliente_id, marca_principal, marcas_favoritas')
      .eq('user_id', userId),
  ])

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insMap = new Map<string, any>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const i of (insights ?? []) as any[]) if (i.cliente_id) insMap.set(i.cliente_id, i)

  const marcaLow = (marca ?? '').toLowerCase().trim()
  const casados: ClienteCasado[] = []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const c of (clientes ?? []) as any[]) {
    if (!c.telefone || !String(c.telefone).trim()) continue

    /* Gênero: só exclui quem é do gênero OPOSTO ao do produto. Cliente sem
       gênero cadastrado fica (não sabemos — não vamos tirar por engano). */
    if (generoOferta) {
      const gc = String(c.genero ?? '').trim().toUpperCase().charAt(0)
      if ((gc === 'M' || gc === 'F') && gc !== generoOferta) continue
    }

    const tamsCliente = [c.tamanho_camiseta, c.tamanho_calca, c.tamanho_tenis].filter(Boolean)
    if (!clienteServeProduto(tamsCliente, tams)) continue

    /* quais tamanhos do cliente casaram (pra mostrar) */
    const casaram = tamsCliente.filter(tc => clienteServeProduto([tc], tams))

    /* afinidade de marca: observação escrita OU insight */
    let afinidade = false
    if (marcaLow) {
      const obs = String(c.observacoes ?? '').toLowerCase()
      const ins = insMap.get(c.id)
      const favs: string[] = Array.isArray(ins?.marcas_favoritas) ? ins.marcas_favoritas : []
      afinidade = obs.includes(marcaLow)
        || String(ins?.marca_principal ?? '').toLowerCase() === marcaLow
        || favs.some(m => String(m).toLowerCase() === marcaLow)
    }

    casados.push({
      id: c.id,
      nome: c.nome,
      telefone: c.telefone,
      tamanhos: casaram,
      afinidadeMarca: afinidade,
      motivo: `veste ${casaram.join('/')}${afinidade && marca ? ` · curte ${marca}` : ''}`,
    })
  }

  /* quem tem afinidade de marca primeiro */
  casados.sort((a, b) => Number(b.afinidadeMarca) - Number(a.afinidadeMarca))
  return casados
}

/* Resolve a lista de clientes-alvo pelo critério (código, não modelo) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function resolverPublico(admin: any, userId: string, ocasiaoKey: string, criterio: CriterioPublico): Promise<{ id: string; nome: string; telefone: string | null }[]> {
  const oc = OCASIOES[ocasiaoKey]
  const agora = new Date()

  const { data: clientes } = await admin
    .from('clientes').select('id, nome, telefone, genero').eq('user_id', userId).limit(2000)
  const lista = (clientes ?? []) as { id: string; nome: string; telefone: string | null; genero: string | null }[]
  const comTel = lista.filter(c => c.telefone && String(c.telefone).trim())

  if (criterio === 'homens') return comTel.filter(c => (c.genero ?? '').toUpperCase().startsWith('M'))
  if (criterio === 'mulheres') return comTel.filter(c => (c.genero ?? '').toUpperCase().startsWith('F'))

  if (criterio === 'ativos') {
    const desde = new Date(Date.now() - 90 * 86400000).toISOString().split('T')[0]
    const { data: vendas } = await admin.from('vendas').select('cliente_id').eq('user_id', userId).gte('data_venda', desde)
    const ativos = new Set((vendas ?? []).map((v: { cliente_id: string | null }) => v.cliente_id).filter(Boolean))
    return comTel.filter(c => ativos.has(c.id))
  }

  if (criterio === 'compraram_presente_ocasiao' && oc) {
    let inicio = new Date(agora.getFullYear(), oc.janela[0][0] - 1, oc.janela[0][1])
    const fim = new Date(agora.getFullYear(), oc.janela[1][0] - 1, oc.janela[1][1])
    if (fim < agora) inicio = new Date(agora.getFullYear() + 1, oc.janela[0][0] - 1, oc.janela[0][1])
    const anoJanela = inicio.getFullYear() - 1
    const ini = `${anoJanela}-${String(oc.janela[0][0]).padStart(2, '0')}-${String(oc.janela[0][1]).padStart(2, '0')}`
    const fimStr = `${anoJanela}-${String(oc.janela[1][0]).padStart(2, '0')}-${String(oc.janela[1][1]).padStart(2, '0')}`
    const { data: vendas } = await admin.from('vendas').select('cliente_id, data_venda').eq('user_id', userId).gte('data_venda', ini).lte('data_venda', fimStr)
    const ids = new Set((vendas ?? []).map((v: { cliente_id: string | null }) => v.cliente_id).filter(Boolean))
    return comTel.filter(c => ids.has(c.id))
  }

  return comTel // 'todos'
}
