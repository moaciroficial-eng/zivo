import { NextRequest } from 'next/server'
import { autenticarAgente, consultarRascunho, ehResposta } from '@/lib/agente-servidor'

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agente = autenticarAgente(req)
  if (ehResposta(agente)) return agente
  const { id } = await ctx.params
  return consultarRascunho(agente, id)
}
