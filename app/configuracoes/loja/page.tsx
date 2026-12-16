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

  /* Porteiro do WhatsApp: consulta separada de propósito. Antes da
     migration as colunas não existem e a consulta falha sem derrubar
     o resto das configurações — a tela mostra "aguardando ativação". */
  const { data: porteiroCfg, error: porteiroErr } = await supabase
    .from('loja_config')
    .select('porteiro_ativo, porteiro_mensagem')
    .eq('user_id', user.id)
    .maybeSingle()

  /* Token nunca vai inteiro pro navegador: a tela recebe só se existe
     token salvo e a máscara (últimos 4). O valor fica no servidor/banco.
     Montado campo a campo (sem espalhar o resto da linha) pra garantir
     que nenhum outro campo sensível vaze pra tela sem querer. */
  const configSegura = config
    ? {
        nome_loja: config.nome_loja ?? null,
        horario: config.horario ?? null,
        endereco: config.endereco ?? null,
        info_extra: config.info_extra ?? null,
        owner_phone: config.owner_phone ?? null,
        ativo: config.ativo ?? null,
        proativo_ativo: config.proativo_ativo ?? null,
        desconto_aniversario: config.desconto_aniversario ?? null,
        vende_tenis: config.vende_tenis ?? null,
        vende_feminino: config.vende_feminino ?? null,
        whatsapp_provider: config.whatsapp_provider ?? null,
        meta_phone_number_id: config.meta_phone_number_id ?? null,
        meta_waba_id: config.meta_waba_id ?? null,
        meta_token_configurado: !!config.meta_access_token,
        meta_token_mascara: mascararSegredo(config.meta_access_token),
        anotacoes_dono: config.anotacoes_dono ?? null,
        porteiro_disponivel: !porteiroErr,
        porteiro_ativo: porteiroCfg?.porteiro_ativo ?? null,
        porteiro_mensagem: porteiroCfg?.porteiro_mensagem ?? null,
      }
    : null

  return <LojaConfigClient user={{ id: user.id, email: user.email ?? '' }} config={configSegura} />
}
