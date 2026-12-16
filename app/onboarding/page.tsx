import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { classificarAmbiente } from '@/lib/ambiente'
import { normalizarProgresso, planoValido, type PlanoEntradaId } from '@/lib/onboarding'
import OnboardingClient, { type OnboardingInicial } from './OnboardingClient'

export const metadata: Metadata = { title: 'Entrada guiada — Terny' }

/* Entrada guiada do lojista novo: plano → loja → produtos → WhatsApp
   → Pix → pronto, um passo por vez e retomável.

   Segurança de teste: em preview apontando pro banco de PRODUÇÃO
   (faixa vermelha), a tela entra em DEMONSTRAÇÃO — não lê Pix/token
   da loja real pra tela e não salva nada. Assim dá pra testar no
   celular logado na Moca.us sem tocar no banco real. */
export default async function OnboardingPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const ambiente = classificarAmbiente({
    VERCEL_ENV: process.env.VERCEL_ENV,
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  })
  const demo = ambiente.perigoBancoProducao

  const planoMetadata = (user.user_metadata as Record<string, unknown> | null)?.plano_escolhido
  const planoSugerido: PlanoEntradaId | null = planoValido(planoMetadata) ? planoMetadata : null

  if (demo) {
    const inicial: OnboardingInicial = {
      userId: user.id,
      demo: true,
      progressoServidor: null,
      progressoDisponivel: false,
      planoSugerido,
      assinatura: null,
      loja: { nome: '', cidade: '', endereco: '', horario: '', whatsappDono: '' },
      totalProdutos: 0,
      whatsapp: { provider: null, temPhoneNumberId: false, temToken: false, embeddedDisponivel: false },
      pix: { chave: '', recebedor: '', tipo: 'cnpj', ativo: false, disponivel: false },
    }
    return <OnboardingClient inicial={inicial} />
  }

  const colunasBase =
    'nome_loja, horario, endereco, owner_phone, whatsapp_provider, meta_phone_number_id, meta_access_token'
  const [progressoRes, assinaturaRes, produtosRes] = await Promise.all([
    supabase.from('onboarding_progresso').select('*').eq('user_id', user.id).maybeSingle(),
    supabase.from('assinaturas').select('plano, status, trial_ate').eq('user_id', user.id).maybeSingle(),
    supabase.from('estoque').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
  ])

  /* Pix tolerante enquanto a migration do fechamento não está em
     produção: sem as colunas, a tela abre e avisa, sem fingir. */
  let pixDisponivel = true
  let { data: config, error: erroConfig } = await supabase
    .from('loja_config')
    .select(`${colunasBase}, pix_chave, pix_nome_recebedor, pix_tipo, pix_ativo`)
    .eq('user_id', user.id)
    .maybeSingle()
  if (erroConfig) pixDisponivel = false
  if (!config) {
    const fallback = await supabase
      .from('loja_config')
      .select(colunasBase)
      .eq('user_id', user.id)
      .maybeSingle()
    if (fallback.data) {
      config = fallback.data as unknown as typeof config
      pixDisponivel = false
    }
  }
  const cfg = (config ?? {}) as Record<string, unknown>
  const texto = (v: unknown) => (typeof v === 'string' ? v : '')

  const inicial: OnboardingInicial = {
    userId: user.id,
    demo: false,
    progressoServidor: progressoRes.data ? normalizarProgresso(progressoRes.data) : null,
    progressoDisponivel: !progressoRes.error,
    planoSugerido:
      planoSugerido ?? (planoValido(assinaturaRes.data?.plano) ? assinaturaRes.data.plano : null),
    assinatura: assinaturaRes.data
      ? {
          plano: assinaturaRes.data.plano ?? null,
          status: assinaturaRes.data.status,
          trialAte: assinaturaRes.data.trial_ate ?? null,
        }
      : null,
    loja: {
      nome: texto(cfg.nome_loja),
      cidade: '',
      endereco: texto(cfg.endereco),
      horario: texto(cfg.horario),
      whatsappDono: texto(cfg.owner_phone),
    },
    totalProdutos: produtosRes.count ?? 0,
    whatsapp: {
      provider: texto(cfg.whatsapp_provider) || null,
      temPhoneNumberId: !!cfg.meta_phone_number_id,
      /* Token nunca vai pra tela: só o fato de existir. */
      temToken: !!cfg.meta_access_token,
      embeddedDisponivel: !!(process.env.NEXT_PUBLIC_META_APP_ID && process.env.NEXT_PUBLIC_META_CONFIG_ID),
    },
    pix: {
      chave: texto(cfg.pix_chave),
      recebedor: texto(cfg.pix_nome_recebedor),
      tipo: texto(cfg.pix_tipo) || 'cnpj',
      ativo: cfg.pix_ativo === true,
      disponivel: pixDisponivel,
    },
  }

  return <OnboardingClient inicial={inicial} />
}
