import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getModo } from '@/lib/modo'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { lerSegredos } from '@/lib/segredos'

/* Estado atual do modo + se o dono já definiu um PIN. */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ modo: 'dono', temPin: false })

  const ctx = await getTenantContext()
  const segredos = await lerSegredos(adminClient(), ctx?.tenantId ?? user.id)

  const modo = await getModo()
  return NextResponse.json({ modo, temPin: !!segredos.modo_pin_hash, papel: ctx?.role ?? 'owner' })
}
