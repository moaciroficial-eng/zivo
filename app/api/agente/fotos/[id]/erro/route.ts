import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, marcarFotoErro } from '@/lib/agente-servidor'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    const { id } = await params
    const corpo = await req.json().catch(() => null) as { motivo?: string } | null
    return await marcarFotoErro(ctx, id, corpo?.motivo ?? 'sem motivo informado')
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao marcar erro' }, { status: 500 })
  }
}
