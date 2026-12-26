import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { ehFundador } from '@/lib/fundador'
import { BUCKET_CONVERSAS, midiaPertenceAoTenant } from '@/lib/midia-privada'

/* Mídia privada de conversa (S-11): o inbox pede
   /api/whatsapp/midia/<tenantId>/<arquivo>; aqui conferimos que a
   mídia é da loja do contexto logado e redirecionamos pra signed
   URL curta do bucket privado. Sem login ou de outra loja: 404
   (não confirma existência — anti-IDOR). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const ctx = await getTenantContext()
  if (!ctx) return new NextResponse('Não autorizado', { status: 401 })

  const { path: partes } = await params
  const path = (partes ?? []).map(decodeURIComponent).join('/')
  if (!path || path.includes('..')) return new NextResponse('Não encontrado', { status: 404 })
  if (!midiaPertenceAoTenant(path, ctx.tenantId) && !ehFundador(ctx.user.email)) {
    return new NextResponse('Não encontrado', { status: 404 })
  }

  const admin = adminClient()
  const { data, error } = await admin.storage
    .from(BUCKET_CONVERSAS)
    .createSignedUrl(path, 300)
  if (error || !data?.signedUrl) return new NextResponse('Não encontrado', { status: 404 })
  return NextResponse.redirect(data.signedUrl)
}
