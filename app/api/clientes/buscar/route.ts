import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

/* Busca simples de clientes por nome (pra "adicionar cliente" numa oferta
   quando o produto não casou com ninguém automaticamente). */
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const termo = (request.nextUrl.searchParams.get('termo') || '').trim()
  let q = supabase.from('clientes').select('id, nome, telefone').eq('user_id', tenantId)
  if (termo) q = q.ilike('nome', `%${termo}%`)
  const { data } = await q.order('nome', { ascending: true }).limit(20)

  return NextResponse.json({ clientes: (data ?? []).filter(c => c.telefone) })
}
