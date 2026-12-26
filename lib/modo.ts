import { cookies } from 'next/headers'
import { createHash } from 'crypto'

/* Modo funcionária — restrição de acesso no MESMO login da loja, protegida
   por PIN. É uma trava operacional (esconde métricas sensíveis, limita preço
   e desconto), não um isolamento de segurança forte: como o navegador tem a
   sessão do dono, é adequado pra uso no balcão, não contra alguém técnico.

   Fase 4: funcionário com LOGIN PRÓPRIO (papel member) cai no modo
   funcionária automaticamente pelo papel — o PIN fica só pro balcão
   compartilhado no login do dono, como transição. */

export type Modo = 'dono' | 'funcionaria'
export const COOKIE_MODO = 'zivo_modo'

/* Lê o modo atual no servidor (Server Components / rotas).
   Papel member = funcionária sempre (não depende de cookie/PIN). */
export async function getModo(): Promise<Modo> {
  const store = await cookies()
  if (store.get(COOKIE_MODO)?.value === 'funcionaria') return 'funcionaria'
  try {
    const { getTenantContext } = await import('@/lib/tenant')
    const ctx = await getTenantContext()
    if (ctx && ctx.role === 'member') return 'funcionaria'
  } catch { /* sem contexto (ex.: página pública): modo dono */ }
  return 'dono'
}

/* Hash do PIN — sha256(tenantId:pin). Suficiente pra uma trava de balcão.
   (tenantId = user_id do dono, mesmo valor de antes pro login atual.) */
export function hashPin(tenantId: string, pin: string): string {
  return createHash('sha256').update(`${tenantId}:${String(pin).trim()}`).digest('hex')
}

/* Limite de desconto que a funcionária pode aplicar numa venda. */
export const DESCONTO_MAX_FUNCIONARIA = 60
