import { NextRequest, NextResponse } from 'next/server'
import { autenticarAgente, ehResposta } from '@/lib/agente-servidor'
import { contextoPlano, salvarPlanoAgente } from '@/lib/plano-meta-servidor'

/* Portinha do plano da meta: GET entrega o contexto vivo da loja
   (meta, ritmo, estoque, clientes, calendário, aniversários e as
   pistas do motor) pra Muse pensar o plano diário; POST devolve o
   plano no formato de metas.plano, com travas no servidor, nascendo
   aguardando aprovação do dono. */

export async function GET(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  try {
    return await contextoPlano(ctx, req.nextUrl.searchParams.get('mes'))
  } catch (err) {
    return NextResponse.json(
      { ok: false, erro: err instanceof Error ? err.message : 'falha ao montar contexto do plano' },
      { status: 500 },
    )
  }
}

export async function POST(req: NextRequest) {
  const ctx = autenticarAgente(req)
  if (ehResposta(ctx)) return ctx
  const corpo = await req.json().catch(() => null)
  if (!corpo) return NextResponse.json({ ok: false, erro: 'JSON inválido.' }, { status: 422 })
  try {
    return await salvarPlanoAgente(ctx, corpo)
  } catch (err) {
    return NextResponse.json(
      { ok: false, erro: err instanceof Error ? err.message : 'falha ao salvar plano' },
      { status: 500 },
    )
  }
}
