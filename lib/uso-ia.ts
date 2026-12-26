import { adminClient } from '@/lib/supabase/admin'
import { limitesDoPlano, type Assinatura } from '@/lib/assinatura'
import { tabelaAusente } from '@/lib/tenant-core'

/* ══════════════════════════════════════════════════════════════
   COTAS DE IA POR LOJA (S-16 / custo por tenant)

   A chave Anthropic é global (custo do Terny); sem cota, uma loja
   pode consumir o orçamento de todas. Uso mensal por loja em
   uso_mensal (RPC atômica registrar_uso_ia), limite pelo plano.
   Loja isenta (fundadora) nunca é barrada. Pré-migration: sem
   tabela, não barra (comportamento atual) — a cota liga junto
   com a migration.

   Escopo: IA do painel (chat, consultora, gerente). O atendimento
   automático ao cliente registra uso mas NÃO é barrado aqui —
   parar de responder cliente no meio do mês é pior que o custo;
   o teto dele é o rate limit + plano, revisável com dado real.
   ══════════════════════════════════════════════════════════════ */

export function mesAtual(agora = new Date()): string {
  return `${agora.getUTCFullYear()}-${String(agora.getUTCMonth() + 1).padStart(2, '0')}`
}

/* Registra 1 chamada e diz se ainda está dentro da cota.
   Retorna { permitido, uso, limite }. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function consumirCotaIA(tenantId: string, opts: { isento?: boolean; admin?: any } = {}): Promise<{ permitido: boolean; uso: number; limite: number }> {
  const admin = opts.admin ?? adminClient()
  try {
    const { data: ass } = await admin.from('assinaturas').select('plano, status, isento').eq('user_id', tenantId).maybeSingle()
    const assinatura = ass as Pick<Assinatura, 'plano' | 'status' | 'isento'> | null
    const limite = limitesDoPlano(assinatura?.plano ?? null, assinatura?.status).iaMes
    const isento = opts.isento === true || assinatura?.isento === true

    const { data, error } = await admin.rpc('registrar_uso_ia', { p_user_id: tenantId, p_mes: mesAtual() })
    if (error) {
      if (!tabelaAusente(error)) console.error('[uso-ia] rpc falhou', error.message)
      return { permitido: true, uso: 0, limite }
    }
    const uso = typeof data === 'number' ? data : 0
    return { permitido: isento || uso <= limite, uso, limite }
  } catch {
    return { permitido: true, uso: 0, limite: 0 }
  }
}
