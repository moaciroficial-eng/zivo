import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { clienteServeProduto } from '@/lib/tamanhos'
import { casaProduto, pontuacaoProduto } from '@/lib/busca-produtos'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

/* Lista produtos do estoque QUE TÊM FOTO na biblioteca, pra mandar no chat.
   Sabe o tamanho do cliente (via contato) e marca quais peças servem nele,
   ordenando as que servem primeiro. Busca tolerante (lib/busca-produtos):
   "camiseta GG Aramis" casa em qualquer ordem, sem acento, plural/sinônimo,
   tamanho filtrando pelo disponível. Retorna total e quantos casaram mas
   estão SEM foto (pra tela explicar por que não aparecem). */

type TamanhoQtd = { tamanho: string | number; qtd: number }

const LIMITE_TELA = 60

/* PostgREST corta em 1000 linhas por padrão — sem paginar, loja com
   estoque/fotos acima disso "perdia" produtos na busca sem avisar. */
async function buscarTudo<T>(montar: (de: number, ate: number) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const tudo: T[] = []
  const PAGINA = 1000
  for (let de = 0; ; de += PAGINA) {
    const { data } = await montar(de, de + PAGINA - 1)
    const lote = data ?? []
    tudo.push(...lote)
    if (lote.length < PAGINA) break
  }
  return tudo
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { contatoId, q } = await request.json() as { contatoId?: string; q?: string }
  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  // Tamanhos do cliente (se o contato estiver vinculado a um cliente) —
  // sempre filtrando pelo dono: contato/cliente de outra loja não entra.
  let tamsCliente: (string | null)[] = []
  if (contatoId) {
    const { data: c } = await admin.from('whatsapp_contatos').select('cliente_id')
      .eq('id', contatoId).eq('user_id', tenantId).maybeSingle()
    if (c?.cliente_id) {
      const { data: cli } = await admin.from('clientes')
        .select('tamanho_camiseta, tamanho_calca, tamanho_tenis')
        .eq('id', c.cliente_id).eq('user_id', tenantId).maybeSingle()
      if (cli) tamsCliente = [cli.tamanho_camiseta, cli.tamanho_calca, cli.tamanho_tenis]
    }
  }

  const [estoque, fotos, enviadas] = await Promise.all([
    buscarTudo((de, ate) => admin.from('estoque')
      .select('id, nome, marca, cor, categoria, preco_venda, preco_promocional, promocao_valida_until, tamanhos, genero, status')
      .eq('user_id', tenantId).not('status', 'eq', 'vendido').range(de, ate)),
    buscarTudo((de, ate) => admin.from('biblioteca_fotos').select('url, estoque_ids')
      .eq('user_id', tenantId).range(de, ate)),
    // fotos JÁ ENVIADAS pra ESSE contato (pra não mandar de novo)
    contatoId
      ? buscarTudo((de, ate) => admin.from('whatsapp_mensagens').select('raw')
          .eq('contato_id', contatoId).eq('user_id', tenantId)
          .eq('direcao', 'enviada').eq('tipo', 'imagem').range(de, ate))
      : Promise.resolve([] as { raw: unknown }[]),
  ])

  // URLs de imagem já enviadas nesse contato
  const urlsEnviadas = new Set<string>()
  for (const m of enviadas as { raw: { image?: { imageUrl?: string } } | null }[]) {
    const u = m.raw?.image?.imageUrl
    if (u) urlsEnviadas.add(u)
  }

  // estoque_id → url da foto
  const fotoDe = new Map<string, string>()
  for (const f of fotos) {
    for (const id of (f.estoque_ids ?? [])) if (!fotoDe.has(id)) fotoDe.set(id, f.url)
  }

  const busca = q ?? ''
  const casados = estoque
    .map(e => {
      const tams = ((e.tamanhos as TamanhoQtd[]) ?? []).filter(t => Number(t.qtd) > 0)
      const tamanhosDisp = tams.map(t => String(t.tamanho))
      const serve = tamsCliente.some(Boolean)
        ? clienteServeProduto(tamsCliente, tamanhosDisp)
        : false
      const casa = tamanhosDisp.length > 0 && casaProduto({ ...e, tamanhosDisp }, busca)
      return { e, tamanhosDisp, serve, casa, temFoto: fotoDe.has(e.id) }
    })
    .filter(x => x.casa)

  const semFoto = casados.filter(x => !x.temFoto).length
  const comFoto = casados
    .filter(x => x.temFoto)
    .map(x => ({
      ...x,
      jaEnviada: urlsEnviadas.has(fotoDe.get(x.e.id)!),
      pontos: pontuacaoProduto({ ...x.e, tamanhosDisp: x.tamanhosDisp }, busca),
    }))
    // não enviadas primeiro; depois as que servem no cliente; depois relevância
    .sort((a, b) =>
      Number(a.jaEnviada) - Number(b.jaEnviada) ||
      Number(b.serve) - Number(a.serve) ||
      b.pontos - a.pontos)

  const hoje = new Date().toISOString().slice(0, 10)
  const itens = comFoto.slice(0, LIMITE_TELA).map(x => {
    const promoValida = x.e.preco_promocional != null && (!x.e.promocao_valida_until || x.e.promocao_valida_until >= hoje)
    return {
      estoque_id: x.e.id,
      nome: x.e.nome,
      marca: x.e.marca,
      cor: x.e.cor,
      preco_venda: x.e.preco_venda,
      preco_promocional: promoValida ? x.e.preco_promocional : null,
      foto_url: fotoDe.get(x.e.id)!,
      tamanhos: x.tamanhosDisp,
      serve: x.serve,
      ja_enviada: x.jaEnviada,
    }
  })

  return NextResponse.json({
    ok: true,
    itens,
    total: comFoto.length,
    semFoto,
    temCliente: tamsCliente.some(Boolean),
  })
}
