import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { sanitizarPecasOferta, type PecaOferta } from '@/lib/ofertas'

type TamanhoQtd = { tamanho: string | number; qtd: number }
type EstoqueRow = { id: string; tamanhos: TamanhoQtd[] | null; status: string | null }

/* Devolve uma oferta já salva com o estoque RECHECADO na hora -- marca peça
   esgotada (sem nenhum tamanho com qtd > 0) e lista os tamanhos que ainda
   estão disponíveis, pro quadro de "Copiar oferta" avisar o dono antes de
   encaminhar de novo. Preço de/por fica como foi negociado na oferta original
   (o quadro só confere estoque, não recalcula preço). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data: oferta } = await admin.from('ofertas')
    .select('id, pecas, contato_id, cliente_id, status, created_at').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (!oferta) return NextResponse.json({ ok: false, erro: 'Oferta não encontrada.' }, { status: 404 })

  const pecas = (oferta.pecas ?? []) as PecaOferta[]
  const ids = pecas.map(p => p.estoque_id)
  const { data: estoqueRows } = ids.length
    ? await admin.from('estoque').select('id, tamanhos, status').eq('user_id', user.id).in('id', ids)
    : { data: [] as EstoqueRow[] }
  const porId = new Map((estoqueRows ?? []).map((e: EstoqueRow) => [e.id, e]))

  const itens = pecas.map(p => {
    const e = porId.get(p.estoque_id)
    if (!e || e.status === 'vendido') {
      return { ...p, tamanhosDisponiveis: [] as string[], esgotado: true }
    }
    const tamanhosDisponiveis = ((e.tamanhos ?? []) as TamanhoQtd[])
      .filter(t => Number(t.qtd) > 0).map(t => String(t.tamanho))
    return { ...p, tamanhosDisponiveis, esgotado: tamanhosDisponiveis.length === 0 }
  })

  return NextResponse.json({ ok: true, ofertaId: oferta.id, contatoId: oferta.contato_id, status: oferta.status, createdAt: oferta.created_at, itens })
}

/* Edita uma oferta salva da biblioteca: nome (vazio volta pro automático),
   arquivar/desarquivar e/ou peças (preço/tamanho ajustados no quadro).
   Nome/arquivada dependem da migration 20261212 -- sem ela, erro claro em
   vez de fingir que salvou. */
export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })

  const body = await request.json().catch(() => ({})) as {
    nome?: unknown; arquivada?: unknown; pecas?: unknown
  }
  const update: Record<string, unknown> = {}
  if ('nome' in body) {
    if (body.nome != null && typeof body.nome !== 'string') {
      return NextResponse.json({ ok: false, erro: 'Nome inválido.' }, { status: 400 })
    }
    const nome = typeof body.nome === 'string' ? body.nome.trim().slice(0, 80) : ''
    update.nome = nome || null
  }
  if ('arquivada' in body) {
    if (typeof body.arquivada !== 'boolean') {
      return NextResponse.json({ ok: false, erro: 'Valor inválido pra arquivar.' }, { status: 400 })
    }
    update.arquivada = body.arquivada
  }
  if ('pecas' in body) {
    const pecas = sanitizarPecasOferta(body.pecas)
    if (!pecas) return NextResponse.json({ ok: false, erro: 'Peças inválidas.' }, { status: 400 })
    update.pecas = pecas
  }
  if (Object.keys(update).length === 0) {
    return NextResponse.json({ ok: false, erro: 'Nada pra salvar.' }, { status: 400 })
  }

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data, error } = await admin.from('ofertas')
    .update(update).eq('id', id).eq('user_id', user.id).select('id').maybeSingle()
  if (error) {
    const faltaMigration = 'nome' in update || 'arquivada' in update
    return NextResponse.json({
      ok: false,
      erro: faltaMigration
        ? 'Pra renomear/arquivar, falta aplicar a migration da biblioteca de ofertas no Supabase.'
        : 'Falha ao salvar a oferta.',
    }, { status: faltaMigration ? 409 : 500 })
  }
  if (!data) return NextResponse.json({ ok: false, erro: 'Oferta não encontrada.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}

/* Exclui a oferta salva (só a da loja logada). As fotos já enviadas na
   conversa continuam lá; só some o registro da biblioteca/copiar oferta. */
export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data, error } = await admin.from('ofertas')
    .delete().eq('id', id).eq('user_id', user.id).select('id').maybeSingle()
  if (error) return NextResponse.json({ ok: false, erro: 'Falha ao excluir a oferta.' }, { status: 500 })
  if (!data) return NextResponse.json({ ok: false, erro: 'Oferta não encontrada.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
