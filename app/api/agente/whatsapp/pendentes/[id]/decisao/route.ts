import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, registrarDecisaoVendedor } from '@/lib/agente-servidor'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    const { id } = await params
    return await registrarDecisaoVendedor(ctx, id, await req.json().catch(() => null))
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao registrar decisão' }, { status: 500 })
  }
}
