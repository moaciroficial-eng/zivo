import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { erroSemColunaPlano, MIGRACAO_PLANO, mesAtualLoja } from '@/lib/plano-meta-servidor'
import { getTenantContext } from '@/lib/tenant'

/* Dono pede o plano pra Muse ou aprova o plano montado.
   Pedir NÃO chama IA paga nenhuma: só marca 'aguardando_muse' — a
   Muse lê o contexto pela portinha, pensa e devolve o plano, que
   nasce 'aguardando_aprovacao'. Aprovar libera as mensagens.
   Levantar Caixa é outra parada e não passa por aqui. */

export async function POST(request: NextRequest) {
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => request.cookies.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const body = await request.json().catch(() => ({})) as { mes?: string; acao?: string }
  const mes = /^\d{4}-\d{2}$/.test(body.mes ?? '') ? body.mes! : mesAtualLoja()
  const acao = body.acao === 'aprovar' ? 'aprovar' : 'pedir'

  const { data: meta, error: erroLeitura } = await supabase
    .from('metas').select('id, plano, plano_status')
    .eq('user_id', tenantId).eq('mes', mes).maybeSingle()
  if (erroLeitura) {
    return NextResponse.json(
      { error: erroSemColunaPlano(erroLeitura) ? MIGRACAO_PLANO : erroLeitura.message },
      { status: erroSemColunaPlano(erroLeitura) ? 503 : 500 },
    )
  }
  if (!meta) return NextResponse.json({ error: 'Meta não encontrada' }, { status: 404 })

  if (acao === 'aprovar') {
    if (!meta.plano) return NextResponse.json({ error: 'Ainda não há plano pra aprovar.' }, { status: 422 })
    const { error } = await supabase.from('metas')
      .update({ plano_status: 'aprovado', plano_aprovado_em: new Date().toISOString() })
      .eq('user_id', tenantId).eq('mes', mes)
    if (error) {
      return NextResponse.json(
        { error: erroSemColunaPlano(error) ? MIGRACAO_PLANO : error.message },
        { status: erroSemColunaPlano(error) ? 503 : 500 },
      )
    }
    return NextResponse.json({ ok: true, mes, plano_status: 'aprovado' })
  }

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
    ok: true, mes, plano_status: 'aguardando_muse',
    aviso: 'Plano pedido — a Muse monta na próxima passada, com a loja inteira na mão.',
  })
}
