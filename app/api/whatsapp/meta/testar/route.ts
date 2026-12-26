import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { getTenantContext } from '@/lib/tenant'
import { lerSegredos } from '@/lib/segredos'
import { adminClient } from '@/lib/supabase/admin'

/* Valida as credenciais da Meta Cloud API consultando o Graph:
   GET /{phone_number_id}?fields=verified_name,display_phone_number
   Retorna o número/nome conectado se o token e o id estiverem certos. */

const META_API_VERSION = process.env.META_API_VERSION || 'v21.0'

export async function POST(request: NextRequest) {
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => request.cookies.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, erro: 'Não autorizado' }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const body = await request.json() as {
    phoneNumberId?: string; accessToken?: string
  }
  let phoneNumberId = body.phoneNumberId?.trim() ?? ''
  let accessToken = body.accessToken?.trim() ?? ''

  /* Sem token digitado, usa o token já salvo DESTA loja, lido no
     servidor — assim a tela nunca precisa receber o segredo de volta. */
  if (!accessToken || !phoneNumberId) {
    const { data: cfg } = await supabase
      .from('loja_config')
      .select('meta_phone_number_id')
      .eq('user_id', tenantId)
      .maybeSingle()
    if (!phoneNumberId) phoneNumberId = cfg?.meta_phone_number_id?.trim() ?? ''
    if (!accessToken) accessToken = (await lerSegredos(adminClient(), tenantId)).meta_access_token?.trim() ?? ''
  }
  if (!phoneNumberId || !accessToken) {
    return NextResponse.json({ ok: false, erro: 'Preencha o Phone Number ID e o token.' })
  }

  try {
    const url = `https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}?fields=verified_name,display_phone_number`
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = await res.json().catch(() => ({}))

    if (!res.ok) {
      const msg = data?.error?.message || 'Credenciais inválidas ou sem permissão.'
      return NextResponse.json({ ok: false, erro: msg })
    }

    return NextResponse.json({
      ok: true,
      phone: data?.display_phone_number ?? null,
      nome: data?.verified_name ?? null,
    })
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'Falha ao contatar a Meta.' })
  }
}
