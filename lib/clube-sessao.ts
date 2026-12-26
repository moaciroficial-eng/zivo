import { createHmac, timingSafeEqual } from 'node:crypto'

/* Sessão do Clube VIP: cookie assinado (HMAC) — antes era só o e-mail em
   texto puro, forjável por qualquer um que conhecesse o e-mail de um
   membro (achado S-07 da auditoria Fase 1).
   Formato: base64url(email).base64url(hmac_sha256(slug + '.' + email))
   A chave é a service role (só existe no servidor); CLUBE_COOKIE_SECRET
   pode substituí-la se um dia quiserem rotacionar sem mexer no Supabase. */

function chave(): string {
  return process.env.CLUBE_COOKIE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
}

function assinar(slug: string, email: string): string {
  return createHmac('sha256', chave()).update(`${slug}.${email}`).digest('base64url')
}

export function criarCookieClube(slug: string, email: string): string {
  const e = email.trim().toLowerCase()
  return `${Buffer.from(e).toString('base64url')}.${assinar(slug, e)}`
}

/* Devolve o e-mail se a assinatura confere; null se forjado/ausente/sem chave. */
export function lerCookieClube(slug: string, valor: string | null | undefined): string | null {
  if (!valor || !chave()) return null
  const [parteEmail, assinatura] = valor.split('.')
  if (!parteEmail || !assinatura) return null
  let email: string
  try {
    email = Buffer.from(parteEmail, 'base64url').toString('utf8').trim().toLowerCase()
  } catch {
    return null
  }
  if (!email) return null
  const esperado = Buffer.from(assinar(slug, email))
  const recebido = Buffer.from(assinatura)
  if (esperado.length !== recebido.length) return null
  return timingSafeEqual(esperado, recebido) ? email : null
}
