import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getModo } from '@/lib/modo'
import CrediarioClient from './CrediarioClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'Crediário — Terny' }

/* Setor Crediário: tela própria, fora de Vendas. Só leitura aqui —
   receber/quitar é transacional no banco (receber_crediario), igual
   Vendas e Clientes. Preview compartilha o banco de produção, então
   nada nesta página grava sozinho. */
export default async function CrediarioPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const [crediariosRes, clientesRes, pagamentosRes, lojaRes, modo] = await Promise.all([
    /* Todos os crediários (abertos e quitados): a lista mostra os
       abertos por urgência, mas score/limite precisam do histórico. */
    supabase.from('crediario').select('*, parcelas_crediario(*)')
      .eq('user_id', tenantId).order('created_at', { ascending: false }),
    supabase.from('clientes').select('id, nome, telefone')
      .eq('user_id', tenantId).order('nome'),
    /* Livro de pagamentos: antes da migration da Fase 1 a tabela não
       existe — erro vira lista vazia, sem quebrar a tela. */
    supabase.from('crediario_pagamentos').select('*')
      .eq('user_id', tenantId)
      .order('data_pagamento', { ascending: false })
      .order('registrado_em', { ascending: false }),
    supabase.from('loja_config').select('nome_loja')
      .eq('user_id', tenantId).maybeSingle(),
    getModo(),
  ])

  const crediarios = crediariosRes.data ?? []

  /* Limite manual por cliente (coluna da Fase 1): consulta separada pra
     não derrubar a lista de clientes antes da migration. */
  const limiteRes = await supabase.from('clientes')
    .select('id, limite_crediario').eq('user_id', tenantId)
  const limitePorCliente: Record<string, number | null> = {}
  if (!limiteRes.error) {
    for (const c of (limiteRes.data ?? []) as { id: string; limite_crediario: number | null }[]) {
      limitePorCliente[c.id] = c.limite_crediario
    }
  }

  /* Peças levadas: vêm dos produtos da venda que gerou o crediário. */
  const vendaIds = [...new Set(
    (crediarios as { venda_id: string | null }[])
      .map(c => c.venda_id).filter((id): id is string => !!id),
  )]
  const pecasPorVenda: Record<string, { nome: string; qtd: number; tamanho?: string }[]> = {}
  if (vendaIds.length > 0) {
    const { data: vendas } = await supabase.from('vendas')
      .select('id, produtos').eq('user_id', tenantId).in('id', vendaIds)
    for (const v of (vendas ?? []) as { id: string; produtos: unknown }[]) {
      if (Array.isArray(v.produtos)) {
        pecasPorVenda[v.id] = v.produtos as { nome: string; qtd: number; tamanho?: string }[]
      }
    }
  }

  return (
    <CrediarioClient
      user={{ id: tenantId, email: user.email ?? '' }}
      initialCrediarios={crediarios}
      clientes={clientesRes.data ?? []}
      limitePorCliente={limitePorCliente}
      initialPagamentos={pagamentosRes.error ? [] : (pagamentosRes.data ?? [])}
      pecasPorVenda={pecasPorVenda}
      nomeLoja={lojaRes.data?.nome_loja ?? null}
      modo={modo}
    />
  )
}
