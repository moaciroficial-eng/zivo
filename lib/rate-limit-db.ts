import { adminClient } from '@/lib/supabase/admin'
import { rateLimit } from '@/lib/rate-limit'
import { tabelaAusente } from '@/lib/tenant-core'

/* ══════════════════════════════════════════════════════════════
   RATE LIMIT DISTRIBUÍDO (S-16) — sem custo novo

   O limiter em memória (lib/rate-limit.ts) é por instância
   serverless: em escala, cada instância tem seu balde. Aqui o
   balde mora no Postgres (rate_limit_buckets + RPC atômica
   consumir_rate_limit), compartilhado entre instâncias — sem
   contratar Redis/Upstash. Pré-migration ou erro de banco:
   cai pro limiter em memória (nunca abre tudo, nunca derruba).
   ══════════════════════════════════════════════════════════════ */

/* true = permitido, false = estourou. Chave deve incluir escopo +
   identidade (ex.: `pin:${tenantId}:${ip}`, `ia:${tenantId}`). */
export async function rateLimitDistribuido(chave: string, limite: number, janelaSegundos: number): Promise<boolean> {
  try {
    const admin = adminClient()
    const { data, error } = await admin.rpc('consumir_rate_limit', {
      p_chave: chave, p_limite: limite, p_janela_segundos: janelaSegundos,
    })
    if (error) {
      if (!tabelaAusente(error)) console.error('[rate-limit] rpc falhou, usando memória', error.message)
      return rateLimit(chave, limite, janelaSegundos * 1000)
    }
    return data === true
  } catch {
    return rateLimit(chave, limite, janelaSegundos * 1000)
  }
}
