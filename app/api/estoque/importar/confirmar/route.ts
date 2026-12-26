import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

/* Grava os produtos revisados no estoque (status 'disponivel'). */

type Tam = { tamanho: string; qtd: number }
type ProdutoIn = {
  nome: string; marca?: string | null; cor?: string | null; categoria?: string | null
  genero?: string | null; tamanhos?: Tam[]; preco_venda?: number | null; preco_custo?: number | null
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { produtos } = await request.json() as { produtos: ProdutoIn[] }
  if (!Array.isArray(produtos) || !produtos.length) return NextResponse.json({ ok: false, erro: 'Nada pra importar.' }, { status: 400 })

  const limpo = (v: unknown) => { const s = String(v ?? '').trim(); return s && s.toLowerCase() !== 'null' ? s : null }

  /* Categoria precisa bater com a check constraint do banco — normaliza
     sinônimos e cai em 'outros' pra nunca quebrar o insert. */
  const CATS_VALIDAS = new Set(['camiseta','blusa','camisa','regata','calca','bermuda','polo','tenis','chinelo','cueca','meia','bone','acessorios','outros'])
  const CAT_SINONIMOS: Record<string, string> = {
    short: 'bermuda', shorts: 'bermuda',
    sandalia: 'chinelo', chinelos: 'chinelo',
    bota: 'tenis', sapato: 'tenis', sapatenis: 'tenis', tenis: 'tenis',
    jaqueta: 'outros', moletom: 'outros', casaco: 'outros', vestido: 'outros', saia: 'outros', outro: 'outros',
    acessorio: 'acessorios', cinto: 'acessorios', carteira: 'acessorios', oculos: 'acessorios', corrente: 'acessorios',
    chapeu: 'bone', bones: 'bone', meias: 'meia', cuecas: 'cueca',
  }
  const categoriaValida = (v: unknown): string => {
    const s = String(v ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
    if (!s) return 'outros'
    if (CATS_VALIDAS.has(s)) return s
    return CAT_SINONIMOS[s] ?? 'outros'
  }
  const genero = (v: unknown) => { const c = String(v ?? '').toUpperCase().charAt(0); return c === 'M' || c === 'F' ? c : c === 'U' ? 'U' : null }
  const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = []
  for (const p of produtos) {
    if (!p?.nome?.trim()) continue
    const grade = (Array.isArray(p.tamanhos) ? p.tamanhos : [])
      .map(t => ({ tamanho: String(t.tamanho ?? 'UN').trim().toUpperCase() || 'UN', qtd: Math.max(1, Math.round(Number(t.qtd) || 1)) }))
      .filter(t => t.tamanho)
    rows.push({
      user_id: tenantId,
      nome: p.nome.trim(),
      marca: limpo(p.marca),
      cor: limpo(p.cor),
      categoria: categoriaValida(p.categoria),
      genero: genero(p.genero),
      tamanhos: grade.length ? grade : [{ tamanho: 'UN', qtd: 1 }],
      preco_venda: num(p.preco_venda),
      preco_custo: num(p.preco_custo),
      status: 'disponivel',
    })
  }

  let inseridos = 0
  for (let i = 0; i < rows.length; i += 500) {
    const lote = rows.slice(i, i + 500)
    const { error } = await supabase.from('estoque').insert(lote)
    if (error) return NextResponse.json({ ok: false, erro: error.message, inseridos }, { status: 500 })
    inseridos += lote.length
  }

  return NextResponse.json({ ok: true, inseridos })
}
