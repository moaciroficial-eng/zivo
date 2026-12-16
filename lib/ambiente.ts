/* Classificador de ambiente — puro, sem acesso a banco/rede, testável isolado.
   Objetivo: saber, em qualquer tela ou script, se o app está rodando em
   produção, preview ou desenvolvimento, e se o Supabase configurado é o
   banco de PRODUÇÃO (Moca.us) ou um banco de teste.

   Hoje preview e produção compartilham o mesmo banco. Enquanto o banco de
   teste separado não existe (ver docs/ambiente-teste.md), a faixa de aviso
   (app/components/FaixaAmbiente.tsx) usa este classificador pra gritar
   "preview usando banco de produção — não salvar testes aqui".

   O ref de produção abaixo é público: ele já aparece nas URLs públicas das
   fotos da biblioteca. Nenhuma chave/segredo mora neste arquivo. */

export const REF_SUPABASE_PRODUCAO = 'hpaiihfbrvldfxjueeaw'

export type AmbienteApp = 'producao' | 'preview' | 'desenvolvimento'
export type BancoApp = 'producao' | 'teste' | 'desconhecido'
export type TipoFaixaAmbiente = 'perigo' | 'teste'

export interface EnvAmbiente {
  VERCEL_ENV?: string | undefined
  NODE_ENV?: string | undefined
  NEXT_PUBLIC_SUPABASE_URL?: string | undefined
}

export interface ClassificacaoAmbiente {
  ambiente: AmbienteApp
  banco: BancoApp
  /** Ref do projeto Supabase extraído da URL (ex.: 'hpaiihfbrvldfxjueeaw'), ou null. */
  refSupabase: string | null
  /** Host da URL do Supabase configurada (sem caminho, sem chave), ou null. */
  hostSupabase: string | null
  /** true quando um ambiente que NÃO é produção aponta pro banco de produção. */
  perigoBancoProducao: boolean
  /** Faixa a mostrar na tela; null em produção (produção nunca mostra faixa). */
  faixa: TipoFaixaAmbiente | null
  /** Mensagem pronta da faixa; null quando não há faixa. */
  mensagemFaixa: string | null
}

/** Ambiente do app: VERCEL_ENV manda quando existe (preview também roda com
    NODE_ENV=production, então NODE_ENV sozinho não distingue preview). */
export function classificarAmbienteApp(
  vercelEnv: string | undefined,
  nodeEnv: string | undefined,
): AmbienteApp {
  const v = (vercelEnv ?? '').trim().toLowerCase()
  if (v === 'production') return 'producao'
  if (v === 'preview') return 'preview'
  if (v === 'development') return 'desenvolvimento'
  const n = (nodeEnv ?? '').trim().toLowerCase()
  if (n === 'production') return 'producao'
  return 'desenvolvimento'
}

/** Extrai ref + host de uma URL do Supabase. URL ausente/inválida/fora do
    padrão *.supabase.co (e que não seja localhost) devolve ref null. */
export function analisarUrlSupabase(
  url: string | undefined,
): { ref: string | null; host: string | null; local: boolean } {
  const bruto = (url ?? '').trim()
  if (!bruto) return { ref: null, host: null, local: false }
  let parsed: URL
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

/** Banco configurado: produção só se o ref for exatamente o de produção;
    qualquer outro projeto Supabase (ou Supabase local) é banco de teste;
    URL ausente/inválida é desconhecido — nunca chutar. */
export function classificarBanco(url: string | undefined): BancoApp {
  const { ref, local } = analisarUrlSupabase(url)
  if (local) return 'teste'
  if (!ref) return 'desconhecido'
  return ref === REF_SUPABASE_PRODUCAO ? 'producao' : 'teste'
}

export function classificarAmbiente(env: EnvAmbiente): ClassificacaoAmbiente {
  const ambiente = classificarAmbienteApp(env.VERCEL_ENV, env.NODE_ENV)
  const { ref, host } = analisarUrlSupabase(env.NEXT_PUBLIC_SUPABASE_URL)
  const banco = classificarBanco(env.NEXT_PUBLIC_SUPABASE_URL)
  const perigoBancoProducao = ambiente !== 'producao' && banco === 'producao'

  let faixa: TipoFaixaAmbiente | null = null
  let mensagemFaixa: string | null = null
  if (ambiente !== 'producao') {
    const rotulo = ambiente === 'preview' ? 'PREVIEW' : 'DESENVOLVIMENTO'
    if (banco === 'producao') {
      faixa = 'perigo'
      mensagemFaixa = `${rotulo} usando banco de PRODUÇÃO — não salvar testes aqui`
    } else if (banco === 'teste') {
      faixa = 'teste'
      mensagemFaixa = 'Ambiente de teste — banco separado da produção'
    } else {
      faixa = 'perigo'
      mensagemFaixa = `${rotulo} com banco DESCONHECIDO — conferir NEXT_PUBLIC_SUPABASE_URL antes de salvar qualquer coisa`
    }
  }

  return {
    ambiente,
    banco,
    refSupabase: ref,
    hostSupabase: host,
    perigoBancoProducao,
    faixa,
    mensagemFaixa,
  }
}
