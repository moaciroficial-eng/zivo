import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import WhatsAppClient from './WhatsAppClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'WhatsApp — Terny' }

export default async function WhatsAppPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id

  const { data: contatos } = await supabase
    .from('whatsapp_contatos')
    .select('*')
    .eq('user_id', tenantId)
    .order('ultima_mensagem_at', { ascending: false, nullsFirst: false })

  /* "Lead quente": tocou num botão de interesse (ex.: "Quero ver") de um
     template de disparo/campanha, nos últimos 7 dias. Lista de termos fácil
     de estender quando outro template usar outro texto de botão. */
  const TERMOS_INTERESSE = ['quero ver']
  const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
  const seteDiasAtras = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const { data: botoesRecentes } = await supabase
    .from('whatsapp_mensagens')
    .select('contato_id, raw')
    .eq('user_id', tenantId)
    .eq('direcao', 'recebida')
    .gte('timestamp', seteDiasAtras)
    .not('raw->button', 'is', null)

  const leadsQuentes: Record<string, string> = {}
  for (const m of (botoesRecentes ?? []) as { contato_id: string | null; raw: Record<string, unknown> | null }[]) {
    if (!m.contato_id) continue
    const texto = (m.raw?.button as Record<string, unknown> | undefined)?.text as string | undefined
    if (texto && TERMOS_INTERESSE.includes(normalizar(texto))) leadsQuentes[m.contato_id] = texto
  }

  return (
    <WhatsAppClient
      user={{ id: tenantId, email: user.email ?? '' }}
      initialContatos={contatos ?? []}
      leadsQuentes={leadsQuentes}
    />
  )
}
