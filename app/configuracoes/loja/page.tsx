import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import LojaConfigClient from './LojaConfigClient'
import { mascararSegredo } from '@/lib/seguranca'

export const metadata: Metadata = { title: 'Configurações da Loja — Terny' }

export default async function LojaConfigPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: config } = await supabase
    .from('loja_config')
    .select('nome_loja, horario, endereco, info_extra, owner_phone, ativo, proativo_ativo, desconto_aniversario, vende_tenis, vende_feminino, whatsapp_provider, meta_phone_number_id, meta_waba_id, meta_access_token, anotacoes_dono')
    .eq('user_id', user.id)
    .maybeSingle()

  /* Token nunca vai inteiro pro navegador: a tela recebe só se existe
     token salvo e a máscara (últimos 4). O valor fica no servidor/banco. */
  const { meta_access_token, ...resto } = config ?? {}
  const configSegura = config
    ? { ...resto, meta_token_configurado: !!meta_access_token, meta_token_mascara: mascararSegredo(meta_access_token) }
    : null

  return <LojaConfigClient user={{ id: user.id, email: user.email ?? '' }} config={configSegura} />
}
