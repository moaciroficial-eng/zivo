import { NextRequest, NextResponse } from 'next/server'
import { adminClient } from '@/lib/supabase/admin'
import { autorizadoPorSegredo } from '@/lib/seguranca'
import { avaliarDunning, registrarEventoAssinatura, type Assinatura } from '@/lib/assinatura'
import { tabelaAusente } from '@/lib/tenant-core'
import { logErro } from '@/lib/log-erro'

export const maxDuration = 60

/* Dunning diário (Fase 4): trial/inadimplência vencidos além da
   carência → assinatura suspensa + automações da loja param
   (processamento_ativo=false). Em carência → registra aviso
   (banner no painel mostra os dias restantes). Pagou de novo
   (webhook MP volta pra ativa) → reativa processamento.
   Loja isenta/fundadora nunca é suspensa. Fail-closed por
   CRON_SECRET, igual aos outros crons. */
export async function GET(request: NextRequest) {
  if (!autorizadoPorSegredo(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  }
  const admin = adminClient()
  const { data: assinaturas, error } = await admin
    .from('assinaturas').select('*')
    .in('status', ['trial', 'inadimplente', 'ativa', 'suspensa'])
    .limit(1000)
  if (error) {
    if (tabelaAusente(error)) return NextResponse.json({ ok: true, aguardandoMigration: true })
    await logErro('cron/billing-dunning', error)
    return NextResponse.json({ ok: false }, { status: 500 })
  }

  let suspensas = 0, avisos = 0, reativadas = 0
  for (const linha of (assinaturas ?? []) as Assinatura[]) {
    try {
      /* Só loja com organização está sujeita a suspensão automática
         (legado pré-migration não é suspenso por cron). */
      const { data: org } = await admin.from('organizations')
        .select('id, isento, status').eq('owner_user_id', linha.user_id).maybeSingle()
      if (!org) continue
      const acao = avaliarDunning(linha, { isento: org.isento === true })
      const agora = new Date().toISOString()

      if (acao === 'suspender') {
        await admin.from('assinaturas')
          .update({ status: 'suspensa', suspensa_em: agora, atualizado_em: agora })
          .eq('user_id', linha.user_id)
        await admin.from('loja_config').update({ processamento_ativo: false }).eq('user_id', linha.user_id)
        await registrarEventoAssinatura(admin, linha.user_id, 'suspensa_dunning', { statusAnterior: linha.status })
        suspensas++
      } else if (acao === 'avisar') {
        const ultimoAviso = (linha as { ultimo_aviso_em?: string | null }).ultimo_aviso_em
        const precisaAvisar = !ultimoAviso || Date.now() - new Date(ultimoAviso).getTime() > 3 * 86400000
        if (precisaAvisar) {
          await admin.from('assinaturas').update({ ultimo_aviso_em: agora }).eq('user_id', linha.user_id)
            .then(() => {}, () => {})
          await registrarEventoAssinatura(admin, linha.user_id, 'aviso_carencia', { status: linha.status })
          avisos++
        }
      } else if (acao === 'reativar') {
        await admin.from('loja_config').update({ processamento_ativo: true }).eq('user_id', linha.user_id)
        await registrarEventoAssinatura(admin, linha.user_id, 'reativada', {})
        reativadas++
      }
    } catch (err) {
      await logErro('cron/billing-dunning', err, { userId: linha.user_id }, linha.user_id)
    }
  }
  return NextResponse.json({ ok: true, suspensas, avisos, reativadas })
}
