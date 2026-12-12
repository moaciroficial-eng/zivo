import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import {
  nomeAutomaticoOferta, ofertaCombinaBusca, resumoPrecosOferta,
  tamanhosDaOferta, type PecaOferta,
} from '@/lib/ofertas'

/* Biblioteca de ofertas salvas: todas as ofertas da loja logada (sem precisar
   entrar na conversa de ninguém), mais recentes primeiro. Busca por nome da
   oferta, cliente original, peça, marca e tamanho. Isolamento: tudo filtrado
   por user_id da loja logada (ofertas, contatos e clientes).
   As colunas `nome`/`arquivada` vêm da migration 20261212; enquanto ela não
   for aplicada, a lista funciona com nome automático e sem arquivadas
   (resposta traz `semMigration: true` pra tela avisar). */

type OfertaRow = {
  id: string; pecas: PecaOferta[]; status: string; created_at: string
  contato_id: string | null; cliente_id: string | null
  nome?: string | null; arquivada?: boolean | null
}

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })

  const q = request.nextUrl.searchParams.get('q') ?? ''
  const arquivadas = request.nextUrl.searchParams.get('arquivadas') === '1'
  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  const base = 'id, pecas, status, created_at, contato_id, cliente_id'
  let semMigration = false
  let rows: OfertaRow[] = []

  const comColunas = await admin.from('ofertas')
    .select(`${base}, nome, arquivada`)
    .eq('user_id', user.id).eq('arquivada', arquivadas)
    .order('created_at', { ascending: false }).limit(200)

  if (comColunas.error) {
    /* Coluna ainda não existe (migration pendente) -- qualquer outro erro
       também cai aqui, mas a segunda consulta expõe o erro de verdade. */
    semMigration = true
    if (arquivadas) return NextResponse.json({ ok: true, ofertas: [], semMigration })
    const semColunas = await admin.from('ofertas')
      .select(base).eq('user_id', user.id)
      .order('created_at', { ascending: false }).limit(200)
    if (semColunas.error) {
      return NextResponse.json({ ok: false, erro: 'Falha ao carregar as ofertas salvas.' }, { status: 500 })
    }
    rows = (semColunas.data ?? []) as OfertaRow[]
  } else {
    rows = (comColunas.data ?? []) as OfertaRow[]
  }

  /* Nome de quem recebeu originalmente (contato e/ou cadastro), só da loja. */
  const contatoIds = [...new Set(rows.map(r => r.contato_id).filter((v): v is string => !!v))]
  const clienteIds = [...new Set(rows.map(r => r.cliente_id).filter((v): v is string => !!v))]
  const [{ data: contatos }, { data: clientes }] = await Promise.all([
    contatoIds.length
      ? admin.from('whatsapp_contatos').select('id, nome, phone').eq('user_id', user.id).in('id', contatoIds)
      : Promise.resolve({ data: [] as { id: string; nome: string | null; phone: string }[] }),
    clienteIds.length
      ? admin.from('clientes').select('id, nome').eq('user_id', user.id).in('id', clienteIds)
      : Promise.resolve({ data: [] as { id: string; nome: string }[] }),
  ])
  const contatoPorId = new Map((contatos ?? []).map(c => [c.id, c]))
  const clientePorId = new Map((clientes ?? []).map(c => [c.id, c]))

  const ofertas = rows
    .map(r => {
      const pecas = (r.pecas ?? []) as PecaOferta[]
      const clienteNome = (r.cliente_id ? clientePorId.get(r.cliente_id)?.nome : null)
        ?? (r.contato_id ? contatoPorId.get(r.contato_id)?.nome : null) ?? null
      const nome = r.nome?.trim() || nomeAutomaticoOferta({ clienteNome, pecas, createdAt: r.created_at })
      return {
        id: r.id, nome, nomeEditado: !!r.nome?.trim(),
        clienteNome, contatoId: r.contato_id,
        status: r.status, arquivada: !!r.arquivada, createdAt: r.created_at,
        pecas, tamanhos: tamanhosDaOferta(pecas), precos: resumoPrecosOferta(pecas),
      }
    })
    .filter(o => ofertaCombinaBusca(o, q))

  return NextResponse.json({ ok: true, ofertas, semMigration })
}
