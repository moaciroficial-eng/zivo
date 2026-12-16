import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, listarAudiosPendentes } from '@/lib/agente-servidor'

export async function GET(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    return await listarAudiosPendentes(ctx)
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao listar áudios' }, { status: 500 })
  }
}
