import { createClient } from '@supabase/supabase-js'

/* Cliente service_role ÚNICO (antes: criado inline em 55 arquivos).
   Ignora RLS — quem usa é responsável pelo filtro de tenant
   (`.eq('user_id', tenantId)`), ver lib/tenant.ts e o teste de IDOR. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function adminClient(): any {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
}
