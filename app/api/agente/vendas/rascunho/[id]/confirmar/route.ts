import { NextRequest } from 'next/server'
import { autenticarAgente, confirmarRascunho, ehResposta } from '@/lib/agente-servidor'

export const maxDuration = 60

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agente = autenticarAgente(req)
  if (ehResposta(agente)) return agente
  const { id } = await ctx.params
  return confirmarRascunho(agente, id)
}
