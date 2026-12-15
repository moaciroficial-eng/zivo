import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta, listarFotosPendentes } from '@/lib/agente-servidor'

export async function GET(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    return await listarFotosPendentes(ctx)
  } catch (err) {
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha ao listar fotos' }, { status: 500 })
  }
}
