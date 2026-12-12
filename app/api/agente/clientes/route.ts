import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, buscarClientes, ehResposta } from '@/lib/agente-servidor'

export async function GET(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    const clientes = await buscarClientes(ctx.admin, ctx.userId, req.nextUrl.searchParams.get('q') ?? '')
    return NextResponse.json({ ok: true, clientes })
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha na busca' }, { status: 500 })
  }
}
