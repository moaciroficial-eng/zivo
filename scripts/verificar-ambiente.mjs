#!/usr/bin/env node
/* Trava anti-produção: confere pra qual banco este ambiente aponta ANTES de
   qualquer sessão de teste. Lê só NOMES e o HOST das variáveis — nunca
   imprime valor de chave/segredo.

   Uso:
     node scripts/verificar-ambiente.mjs
     npm run verificar-ambiente
   Com as variáveis do preview da Vercel (depois que o banco de teste
   existir — ver docs/ambiente-teste.md):
     vercel env run -e preview -- node scripts/verificar-ambiente.mjs

   Sai com código 1 (erro) quando:
   - preview/desenvolvimento aponta pro banco de PRODUÇÃO;
   - produção aponta pra banco que não é o de produção;
   - a URL do Supabase falta ou é inválida (banco desconhecido);
   - falta variável obrigatória do ambiente de teste;
   - o fallback pra loja original está ligado fora de produção.
   NÃO roda no build de propósito: hoje o preview ainda aponta pra produção
   e o preview precisa continuar verde (com a faixa vermelha de aviso).
   Esta trava é pra depois da troca das variáveis.

   A lógica de classificação espelha lib/ambiente.ts (duplicada aqui pra o
   script rodar em qualquer Node, sem depender de importar TypeScript).
   Se mudar lá, mude aqui também. */

const REF_SUPABASE_PRODUCAO = 'hpaiihfbrvldfxjueeaw' // ref público (URLs de foto)

const OBRIGATORIAS_SEMPRE = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
]

// Obrigatórias quando o ambiente é de teste (preview/desenvolvimento).
const OBRIGATORIAS_TESTE = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_APP_URL',
  'WEBHOOK_SECRET',
  'ZAPI_WEBHOOK_TOKEN',
  'META_APP_SECRET',
]

// Recomendadas no teste (avisam, não travam): pagamento de teste e billing.
const RECOMENDADAS_TESTE = ['MP_ACCESS_TOKEN', 'BILLING_ENFORCE']

// Não devem existir no ambiente de teste: são da Moca.us / custam crédito.
const NAO_DEVERIA_TER_NO_TESTE = [
  'WHATSAPP_USER_ID',
  'OWNER_PHONE',
  'ANTHROPIC_API_KEY',
]

function classificarAmbienteApp(env) {
  const v = (env.VERCEL_ENV ?? '').trim().toLowerCase()
  if (v === 'production') return 'producao'
  if (v === 'preview') return 'preview'
  if (v === 'development') return 'desenvolvimento'
  const n = (env.NODE_ENV ?? '').trim().toLowerCase()
  if (n === 'production') return 'producao'
  return 'desenvolvimento'
}

function analisarUrlSupabase(url) {
  const bruto = (url ?? '').trim()
  if (!bruto) return { ref: null, host: null, local: false }
  let parsed
  try {
    parsed = new URL(bruto)
  } catch {
    return { ref: null, host: null, local: false }
  }
  const host = parsed.hostname.toLowerCase()
  if (host === 'localhost' || host === '127.0.0.1') {
    return { ref: null, host, local: true }
  }
  const m = host.match(/^([a-z0-9]+)\.supabase\.co$/)
  return { ref: m ? m[1] : null, host, local: false }
}

const env = process.env
const ambiente = classificarAmbienteApp(env)
const { ref, host, local } = analisarUrlSupabase(env.NEXT_PUBLIC_SUPABASE_URL)
const banco = local
  ? 'teste'
  : !ref
    ? 'desconhecido'
    : ref === REF_SUPABASE_PRODUCAO
      ? 'producao'
      : 'teste'
const ehTeste = ambiente !== 'producao'

const erros = []
const avisos = []

console.log('Conferência de ambiente do Terny')
console.log(`  ambiente:       ${ambiente}`)
console.log(`  banco Supabase: ${banco}${host ? ` (${host})` : ''}`)

const presentes = (nomes) =>
  nomes.map((n) => `  ${n}: ${(env[n] ?? '').trim() ? 'presente' : 'AUSENTE'}`)
console.log('  variáveis obrigatórias:')
for (const linha of presentes([
  ...OBRIGATORIAS_SEMPRE,
  ...(ehTeste ? OBRIGATORIAS_TESTE : []),
])) {
  console.log(linha)
}

for (const nome of OBRIGATORIAS_SEMPRE) {
  if (!(env[nome] ?? '').trim()) erros.push(`falta a variável obrigatória ${nome}`)
}
if (ehTeste) {
  for (const nome of OBRIGATORIAS_TESTE) {
    if (!(env[nome] ?? '').trim()) {
      erros.push(`falta a variável obrigatória do ambiente de teste ${nome}`)
    }
  }
  for (const nome of RECOMENDADAS_TESTE) {
    if (!(env[nome] ?? '').trim()) {
      avisos.push(`variável recomendada do teste ausente: ${nome}`)
    }
  }
  for (const nome of NAO_DEVERIA_TER_NO_TESTE) {
    if ((env[nome] ?? '').trim()) {
      avisos.push(
        `${nome} está presente no ambiente de teste — conferir se não é valor da Moca.us/produção`,
      )
    }
  }
  if ((env.WHATSAPP_FALLBACK_LOJA_ORIGINAL ?? '').trim() === '1') {
    erros.push(
      'WHATSAPP_FALLBACK_LOJA_ORIGINAL=1 fora de produção: fallback pra loja original tem que ficar desligado no teste',
    )
  }
}

if (banco === 'desconhecido') {
  erros.push(
    'banco desconhecido: NEXT_PUBLIC_SUPABASE_URL ausente ou fora do padrão *.supabase.co',
  )
}
if (ehTeste && banco === 'producao') {
  erros.push(
    `${ambiente.toUpperCase()} apontando pro banco de PRODUÇÃO — não salvar testes aqui (ver docs/ambiente-teste.md)`,
  )
}
if (ambiente === 'producao' && banco !== 'producao' && banco !== 'desconhecido') {
  erros.push('PRODUÇÃO apontando pra banco de teste — conferir as variáveis já')
}

for (const aviso of avisos) console.log(`  AVISO: ${aviso}`)

if (erros.length > 0) {
  for (const erro of erros) console.error(`  ERRO: ${erro}`)
  console.error('Ambiente NÃO liberado pra teste.')
  process.exit(1)
}

console.log(
  ehTeste
    ? 'OK: ambiente de teste apontando pra banco de teste.'
    : 'OK: produção apontando pro banco de produção.',
)
