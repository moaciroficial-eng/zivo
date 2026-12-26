import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import ClubeClient from './ClubeClient'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { lerSegredos } from '@/lib/segredos'
import { mascararSegredo } from '@/lib/seguranca'

export const metadata: Metadata = { title: 'Clube de Oportunidades — Terny' }

function gerarSlug(): string {
  return Array.from({ length: 10 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('')
}

export default async function ClubePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const ctx = await getTenantContext()
  const tenantId = ctx?.tenantId ?? user.id
  const segredos = await lerSegredos(adminClient(), tenantId)

  const { data: cfg } = await supabase
    .from('loja_config')
    .select('nome_loja, clube_ativo, clube_slug, clube_cadastro_aberto, logo_url, clube_como_comprar, clube_dominio')
    .eq('user_id', tenantId)
    .maybeSingle()

  // Garante um slug secreto pra loja
  let slug = cfg?.clube_slug ?? null
  if (!slug) {
    slug = gerarSlug()
    await supabase.from('loja_config').upsert({ user_id: tenantId, clube_slug: slug }, { onConflict: 'user_id' })
  }

  const [{ data: produtos }, { data: fotos }, { data: membrosLista }, { data: vendasClube }, { data: clientes }] = await Promise.all([
    supabase.from('estoque')
      .select('id, nome, marca, cor, preco_venda, preco_custo, tamanhos, data_entrada, oportunidade, preco_oportunidade, combo, combo_texto, status, clube_tamanhos')
      .eq('user_id', tenantId).not('status', 'eq', 'vendido').order('data_entrada', { ascending: true }),
    supabase.from('biblioteca_fotos').select('url, estoque_ids').eq('user_id', tenantId),
    supabase.from('clube_membros').select('id, nome, email, telefone, cliente_id, criado_em').eq('user_id', tenantId).order('criado_em', { ascending: false }),
    supabase.from('clube_pedidos').select('id, produto_nome, valor, email_membro, criado_em').eq('user_id', tenantId).eq('status', 'pago').order('criado_em', { ascending: false }).limit(50),
    supabase.from('clientes').select('id, nome, telefone').eq('user_id', tenantId).order('nome'),
  ])

  const fotoMap: Record<string, string> = {}
  for (const f of (fotos ?? []) as { url: string; estoque_ids: string[] | null }[]) {
    for (const id of (f.estoque_ids ?? [])) if (!fotoMap[id]) fotoMap[id] = f.url
  }

  const origin = process.env.NEXT_PUBLIC_SITE_URL || 'https://zivo-navy.vercel.app'
  const dominio = cfg?.clube_dominio ?? null
  // Se a loja tem domínio próprio, o link do clube é a raiz dele.
  const linkPublico = dominio ? `https://${dominio}` : `${origin}/clube/${slug}`

  return (
    <ClubeClient
      user={{ id: tenantId, email: user.email ?? '' }}
      nomeLoja={cfg?.nome_loja ?? 'sua loja'}
      clubeAtivo={cfg?.clube_ativo ?? false}
      cadastroAberto={cfg?.clube_cadastro_aberto ?? true}
      linkPublico={linkPublico}
      clubeDominio={dominio}
      logoUrl={cfg?.logo_url ?? null}
      comoComprar={cfg?.clube_como_comprar ?? ''}
      mpConfigurado={!!segredos.mp_access_token}
      mpMascara={mascararSegredo(segredos.mp_access_token)}
      produtos={(produtos ?? []) as Produto[]}
      fotoMap={fotoMap}
      membrosLista={(membrosLista ?? []) as Membro[]}
      vendasClube={(vendasClube ?? []) as VendaClube[]}
      clientes={(clientes ?? []) as ClienteRef[]}
    />
  )
}

export type Produto = {
  id: string
  nome: string
  marca: string | null
  cor: string | null
  preco_venda: number | null
  preco_custo: number | null
  tamanhos: { tamanho: string | number; qtd: number }[] | null
  data_entrada: string | null
  oportunidade: boolean | null
  preco_oportunidade: number | null
  combo: boolean | null
  combo_texto: string | null
  status: string | null
  clube_tamanhos: string[] | null
}

export type Membro = { id: string; nome: string | null; email: string; telefone: string | null; cliente_id: string | null; criado_em: string | null }
export type VendaClube = { id: string; produto_nome: string | null; valor: number | null; email_membro: string | null; criado_em: string | null }
export type ClienteRef = { id: string; nome: string; telefone: string | null }
