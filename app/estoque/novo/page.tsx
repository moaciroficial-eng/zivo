import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import EstoqueFormPage from '../_components/EstoqueFormPage'
import ClearScanCookie from '../_components/ClearScanCookie'
import type { ScanData } from '../actions'

import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Novo produto — Terny' }


export default async function NovoEstoquePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const cookieStore = await cookies()
  const raw = cookieStore.get('scan_result')?.value
  const scanData: ScanData | null = raw ? JSON.parse(raw) : null

  /* Duplicar produto: busca o original pra pré-preencher (salva como novo) */
  const sp = await searchParams
  const { data: dup } = sp.duplicar
    ? await supabase.from('estoque').select('*').eq('id', sp.duplicar).eq('user_id', user.id).maybeSingle()
    : { data: null }

  return (
    <>
    {raw && <ClearScanCookie />}
    <EstoqueFormPage
      user={{ id: user.id, email: user.email ?? '' }}
      duplicarDe={dup ?? undefined}
      scanParams={scanData ? {
        nome:           scanData.nome           ?? undefined,
        marca:          scanData.marca          ?? undefined,
        categoria:      scanData.categoria      ?? undefined,
        tamanho:        scanData.tamanho        ?? undefined,
        preco_venda:    scanData.preco_venda    != null ? String(scanData.preco_venda)    : undefined,
        preco_custo:    scanData.preco_custo    != null ? String(scanData.preco_custo)    : undefined,
        codigo_produto: scanData.codigo_produto != null ? String(scanData.codigo_produto) : undefined,
        cor:            scanData.cor            ?? undefined,
      } : undefined}
    />
    </>
  )
}
