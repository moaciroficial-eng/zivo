import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, buscarProdutos, ehResposta } from '@/lib/agente-servidor'

export async function GET(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    const produtos = await buscarProdutos(ctx.admin, ctx.userId, req.nextUrl.searchParams.get('q') ?? '')
    return NextResponse.json({ ok: true, produtos })
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha na busca' }, { status: 500 })
  }
}
