import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'

const INSTANCE = process.env.ZAPI_INSTANCE_ID
const TOKEN    = process.env.ZAPI_TOKEN
const BASE     = `https://api.z-api.io/instances/${INSTANCE}/token/${TOKEN}`

export async function GET(request: NextRequest) {
  const supabaseServer = await createServerClient()
  const { data: { user } } = await supabaseServer.auth.getUser()
  if (!user) return NextResponse.json({ photo: null }, { status: 401 })
  const phone = request.nextUrl.searchParams.get('phone')
  const contatoId = request.nextUrl.searchParams.get('contatoId')
  if (!phone || !INSTANCE || !TOKEN) return NextResponse.json({ photo: null })

  try {
    const normalized = phone.replace(/\D/g, '')
    const number = normalized.startsWith('55') ? normalized : `55${normalized}`
    const clientToken = (process.env.ZAPI_CLIENT_TOKEN ?? TOKEN!).replace(/^﻿/, '').trim()
    const res = await fetch(`${BASE}/profile-picture?phone=${number}`, { cache: 'no-store', headers: { 'Client-Token': clientToken } })
    if (!res.ok) return NextResponse.json({ photo: null })
    const data = await res.json()
    const photo: string | null = data?.link ?? data?.photo ?? data?.url ?? null

    // Salva no banco se tiver contatoId e foto
    if (photo && contatoId && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY
      )
      await supabase.from('whatsapp_contatos').update({ foto_url: photo }).eq('id', contatoId).eq('user_id', user.id)
    }

    return NextResponse.json({ photo })
  } catch {
    return NextResponse.json({ photo: null })
  }
}
