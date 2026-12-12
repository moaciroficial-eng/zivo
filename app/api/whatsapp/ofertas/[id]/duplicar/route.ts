import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { nomeAutomaticoOferta, type PecaOferta } from '@/lib/ofertas'

/* Duplica uma oferta salva da biblioteca (mesmas peças/preços/tamanhos),
   pra ajustar a cópia sem mexer na original. A cópia nasce como oferta da
   mesma loja, ligada à original em origem_oferta_id. Sem a migration
   20261212 a cópia entra sem nome (nome automático na tela). */
export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  /* Tenta ler o nome salvo; se a coluna ainda não existe, lê sem ela. */
  let original: {
    id: string; pecas: PecaOferta[]; contato_id: string | null
    cliente_id: string | null; nome?: string | null
  } | null = null
  const comNome = await admin.from('ofertas')
    .select('id, pecas, contato_id, cliente_id, nome')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (comNome.error) {
    const semNome = await admin.from('ofertas')
      .select('id, pecas, contato_id, cliente_id')
      .eq('id', id).eq('user_id', user.id).maybeSingle()
    original = semNome.data
  } else {
    original = comNome.data
  }
  if (!original) return NextResponse.json({ ok: false, erro: 'Oferta não encontrada.' }, { status: 404 })

  const pecas = (original.pecas ?? []) as PecaOferta[]
  const base = {
    user_id: user.id,
    contato_id: original.contato_id,
    cliente_id: original.cliente_id,
    origem_oferta_id: original.id,
    pecas,
    status: 'enviada',
  }
  const nomeCopia = `Cópia de ${original.nome?.trim() || nomeAutomaticoOferta({ pecas, createdAt: null })}`.slice(0, 80)

  let copia = await admin.from('ofertas').insert({ ...base, nome: nomeCopia }).select('id').single()
  if (copia.error) {
    /* Sem a coluna nome (migration pendente), duplica do mesmo jeito. */
    copia = await admin.from('ofertas').insert(base).select('id').single()
  }
  if (copia.error || !copia.data) {
    return NextResponse.json({ ok: false, erro: 'Falha ao duplicar a oferta.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, ofertaId: copia.data.id })
}
