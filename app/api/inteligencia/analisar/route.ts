import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { rodarInteligencia } from '@/lib/inteligencia/motor'
import { getTenantContext } from '@/lib/tenant'

export const maxDuration = 120

export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ erro: 'não autenticado' }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const admin = createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  /* Motor v3: comportamento calculado em código + IA só pra transformar em ação */
  const resultado = await rodarInteligencia(admin, tenantId)
  return NextResponse.json(resultado)
}
