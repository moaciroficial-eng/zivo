import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, registrarDonoConferiuPix } from '@/lib/agente-servidor'

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agente = autenticarAgente(req)
  if (ehResposta(agente)) return agente
  const { id } = await ctx.params
  try {
    return await registrarDonoConferiuPix(agente, id, await req.json().catch(() => null))
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao registrar conferência' }, { status: 500 })
  }
}
