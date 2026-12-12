/* ══════════════════════════════════════════════════════════════
   ERRO DE IA — tradução única pra tela nunca quebrar nem ficar muda

   Quando a Anthropic falha (sem crédito, chave inválida, limite,
   sobrecarga, timeout), o erro cru vem em inglês técnico
   ("Your credit balance is too low...") e vazava direto pra tela
   do dono em várias rotas — ou pior: a rota nem tinha catch e a
   tela ficava muda (500 sem JSON).

   Regra: NENHUMA rota devolve e.message de erro de IA pro cliente.
   Toda falha de IA passa por mensagemErroIA(), que devolve uma
   frase curta em português simples, sem detalhe técnico e sem
   segredo. O detalhe continua indo pro log do servidor
   (console.error / logErro) onde já existia.
   ══════════════════════════════════════════════════════════════ */

export type TipoErroIA = 'sem_credito' | 'sem_chave' | 'limite' | 'indisponivel' | 'outro'

function textoDoErro(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  try { return JSON.stringify(e) ?? '' } catch { return '' }
}

function statusDoErro(e: unknown): number | null {
  if (e && typeof e === 'object') {
    const s = (e as { status?: unknown }).status
    if (typeof s === 'number') return s
  }
  return null
}

export function classificarErroIA(e: unknown): TipoErroIA {
  const msg = textoDoErro(e).toLowerCase()
  const status = statusDoErro(e)

  if (
    status === 402
    || msg.includes('credit balance')
    || msg.includes('insufficient')
    || msg.includes('billing')
    || msg.includes('sem crédito')
    || msg.includes('sem credito')
  ) return 'sem_credito'

  if (
    status === 401
    || status === 403
    || msg.includes('authentication')
    || msg.includes('invalid api key')
    || msg.includes('api key')
    || msg.includes('x-api-key')
  ) return 'sem_chave'

  if (status === 429 || msg.includes('rate limit') || msg.includes('rate_limit')) return 'limite'

  if (
    status === 500 || status === 502 || status === 503 || status === 529
    || msg.includes('overloaded')
    || msg.includes('timeout')
    || msg.includes('timed out')
    || msg.includes('econnreset')
    || msg.includes('fetch failed')
    || msg.includes('network')
  ) return 'indisponivel'

  return 'outro'
}

/* Mensagem única que o dono lê. Curta, em português, diz o que
   aconteceu e que o resto do sistema segue normal — sem prometer
   prazo que a gente não controla. */
export function mensagemErroIA(e: unknown): string {
  switch (classificarErroIA(e)) {
    case 'sem_credito':
      return 'IA indisponível no momento (sem crédito). O resto do Terny segue normal — tenta de novo quando o crédito voltar.'
    case 'sem_chave':
      return 'IA indisponível no momento (configuração da IA). O resto do Terny segue normal.'
    case 'limite':
      return 'IA indisponível no momento (muita gente usando ao mesmo tempo). Espera um minutinho e tenta de novo.'
    case 'indisponivel':
      return 'IA indisponível no momento. Espera um minutinho e tenta de novo — o resto do Terny segue normal.'
    default:
      return 'IA indisponível no momento. Tenta de novo em instantes — o resto do Terny segue normal.'
  }
}

/* true quando faz sentido tratar como "IA fora do ar" (fallback por
   regra / escalar pro dono) em vez de erro de programação. */
export function iaForaDoAr(e: unknown): boolean {
  return classificarErroIA(e) !== 'outro'
}
