import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import FiscalConfigClient from './FiscalConfigClient'
import { mascararSegredo } from '@/lib/seguranca'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { lerSegredos } from '@/lib/segredos'

export const metadata: Metadata = { title: 'Configuração Fiscal — Terny' }

export default async function FiscalConfigPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id
  const segredos = await lerSegredos(adminClient(), tenantId)

  const { data: cfg } = await supabase
    .from('loja_config')
    .select('nome_loja, endereco, fiscal_ativo, fiscal_cnpj, fiscal_razao_social, fiscal_ie, fiscal_regime, fiscal_csc_id, fiscal_ambiente, fiscal_cep, fiscal_logradouro, fiscal_numero, fiscal_bairro, fiscal_municipio, fiscal_uf, fiscal_cod_municipio, fiscal_cert_path, fiscal_cert_validade')
    .eq('user_id', tenantId)
    .maybeSingle()

  /* CSC é segredo fiscal: a tela recebe só máscara + se existe,
     nunca o valor (achado S-08, Fase 1). */
  const cfgSegura = cfg
    ? { ...cfg, fiscal_csc: mascararSegredo(segredos.fiscal_csc), fiscal_csc_configurado: !!segredos.fiscal_csc }
    : null

  return (
    <FiscalConfigClient
      user={{ id: tenantId, email: user.email ?? '' }}
      cfg={cfgSegura}
      temSenha={!!segredos.fiscal_cert_senha}
    />
  )
}
