import { timingSafeEqual } from 'node:crypto'

/* Helpers puros de segurança — sem acesso a banco/rede, testáveis isolados.
   Usados pela rota de debug, pela tela de configurações (máscara de token)
   e pela resolução de loja (fallback explícito). */

/* Compara dois segredos sem vazar tempo de comparação. Vazio nunca confere. */
export function segredoConfere(recebido: string | null | undefined, esperado: string | null | undefined): boolean {
  const a = (recebido ?? '').trim()
  const b = (esperado ?? '').trim()
  if (!a || !b) return false
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

/* Autorização de rota de debug pelo header Authorization: Bearer <segredo>,
   mesmo padrão já usado em app/api/debug/conversa. */
export function autorizadoPorSegredo(authorization: string | null | undefined, segredo: string | null | undefined): boolean {
  const header = (authorization ?? '').trim()
  if (!header.toLowerCase().startsWith('bearer ')) return false
  return segredoConfere(header.slice(7), segredo)
}

/* Máscara pra exibir segredo salvo sem revelar o valor: só os últimos 4. */
export function mascararSegredo(valor: string | null | undefined): string | null {
  const v = (valor ?? '').trim()
  if (!v) return null
  if (v.length <= 4) return '••••'
  return `••••${v.slice(-4)}`
}

/* Campo de segredo na tela: vazio ou só a máscara significa
   "não mexi — preserva o valor que já está no servidor". */
export function preservarSegredoSalvo(valorDigitado: string | null | undefined): boolean {
  const v = (valorDigitado ?? '').trim()
  return v === '' || v.startsWith('••••')
}

/* Decisão de resolução de loja quando o identificador não casa com
   nenhuma loja: só cai na loja original se o fallback estiver
   explicitamente ligado por env; senão bloqueia (nunca chuta a loja). */
export function destinoSemLojaIdentificada(fallbackExplicitoLigado: boolean): 'fallback-explicito' | 'bloquear' {
  return fallbackExplicitoLigado ? 'fallback-explicito' : 'bloquear'
}

export function fallbackLojaOriginalLigado(env: Record<string, string | undefined> = process.env): boolean {
  return (env.WHATSAPP_FALLBACK_LOJA_ORIGINAL ?? '').trim() === '1'
}
