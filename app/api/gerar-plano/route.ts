import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { erroSemColunaPlano, MIGRACAO_PLANO, mesAtualLoja } from '@/lib/plano-meta-servidor'
import { getTenantContext } from '@/lib/tenant'

/* Antes esta rota chamava a Anthropic (Sonnet pago) pra escrever o
   plano da meta — sem crédito, quebrava com "Erro ao chamar IA".
   Agora quem pensa o plano é a Muse do dono, pela portinha
   (/api/agente/plano): aqui só registramos o pedido, sem custo de
   API. A rota continua existindo pra nenhum chamador antigo quebrar. */

export async function POST(request: NextRequest) {
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => request.cookies.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const body = await request.json().catch(() => ({})) as { mes?: string }
  const mes = /^\d{4}-\d{2}$/.test(body.mes ?? '') ? body.mes! : mesAtualLoja()

  const { data: meta, error: erroLeitura } = await supabase
    .from('metas').select('id, plano')
    .eq('user_id', tenantId).eq('mes', mes).maybeSingle()
  if (erroLeitura) return NextResponse.json({ error: erroLeitura.message }, { status: 500 })
  if (!meta) return NextResponse.json({ error: 'Meta não encontrada' }, { status: 404 })

  const { error } = await supabase.from('metas')
    .update({ plano_status: 'aguardando_muse', plano_pedido_em: new Date().toISOString(), plano_aprovado_em: null })
    .eq('user_id', tenantId).eq('mes', mes)
  if (error) {
    return NextResponse.json(
      { error: erroSemColunaPlano(error) ? MIGRACAO_PLANO : error.message },
      { status: erroSemColunaPlano(error) ? 503 : 500 },
    )
  }
  return NextResponse.json({
    ok: true, mes, plano_status: 'aguardando_muse', plano: meta.plano ?? null,
    aviso: 'Plano pedido — a Muse monta na próxima passada, com a loja inteira na mão.',
  })
}
