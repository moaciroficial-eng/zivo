import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, salvarFotoMelhorada } from '@/lib/agente-servidor'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    const { id } = await params
    return await salvarFotoMelhorada(ctx, id, req)
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao salvar foto' }, { status: 500 })
  }
}
