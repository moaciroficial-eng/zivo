import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, responderWhatsappAgente } from '@/lib/agente-servidor'

export async function POST(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    return await responderWhatsappAgente(ctx, await req.json().catch(() => null))
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao responder' }, { status: 500 })
  }
}
