import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, salvarTranscricaoAudio } from '@/lib/agente-servidor'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    const { id } = await params
    return await salvarTranscricaoAudio(ctx, id, await req.json().catch(() => null))
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao salvar transcrição' }, { status: 500 })
  }
}
