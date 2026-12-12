import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, criarRascunho, ehResposta } from '@/lib/agente-servidor'

export async function POST(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  let corpo
  try { corpo = await req.json() } catch {
    return NextResponse.json({ ok: false, erro: 'JSON inválido.' }, { status: 400 })
  }
  return criarRascunho(ctx, corpo)
}
