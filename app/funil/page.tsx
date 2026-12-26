import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import FunilClient from './FunilClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'Funil — Terny' }

export default async function FunilPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  /* data_venda é a data da venda no resto do sistema (inserts com a data
     do dia/formulário e ordenação/filtros por ela em app/vendas,
     app/dashboard e app/clientes); created_at é só o registro no banco
     (venda retroativa entra hoje com data_venda antiga). É data_venda
     que decide a janela de atribuição do "Comprou". */
  const [qualificacoesRes, contatosRes, vendasRes] = await Promise.all([
    supabase.from('whatsapp_qualificacao')
      .select('id, contato_id, status, origem, iniciado_at, fotos_enviadas')
      .eq('user_id', tenantId).order('iniciado_at', { ascending: false }),
    supabase.from('whatsapp_contatos').select('id, cliente_id').eq('user_id', tenantId),
    supabase.from('vendas').select('cliente_id, data_venda').eq('user_id', tenantId).not('cliente_id', 'is', null),
  ])

  /* Query que falha não pode virar funil zerado silencioso: a tela
     mostra o erro e pede pra recarregar em vez de fingir que é zero. */
  const erro = qualificacoesRes.error || contatosRes.error || vendasRes.error
    ? 'Não consegui carregar os dados do funil agora. Recarregue a página pra tentar de novo — se continuar, os números aqui não são confiáveis.'
    : null

  const clientePorContato: Record<string, string> = {}
  for (const c of (contatosRes.data ?? []) as { id: string; cliente_id: string | null }[]) {
    if (c.cliente_id) clientePorContato[c.id] = c.cliente_id
  }

  const vendasPorCliente: Record<string, string[]> = {}
  for (const v of (vendasRes.data ?? []) as { cliente_id: string | null; data_venda: string | null }[]) {
    if (!v.cliente_id || !v.data_venda) continue
    if (!vendasPorCliente[v.cliente_id]) vendasPorCliente[v.cliente_id] = []
    vendasPorCliente[v.cliente_id].push(v.data_venda)
  }

  return (
    <FunilClient
      qualificacoes={qualificacoesRes.data ?? []}
      clientePorContato={clientePorContato}
      vendasPorCliente={vendasPorCliente}
      erro={erro}
    />
  )
}
