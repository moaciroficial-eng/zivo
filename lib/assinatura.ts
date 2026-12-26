import { tabelaAusente } from './tenant-core.ts'

/* ══════════════════════════════════════════════════════════════
   ASSINATURA (SaaS) — planos, limites, estado e enforcement

   Teste grátis de 14 dias → "ativa" quando o Mercado Pago confirma
   o preapproval. Enforcement (Fase 4): loja com organização e
   assinatura inativa (trial vencido + carência, inadimplente +
   carência, cancelada vencida, suspensa) é BLOQUEADA de verdade:
   painel redireciona pra /assinatura, automações param
   (processamento_ativo=false via cron de dunning) e rotas de IA/
   envio respondem 402. Organização isenta (fundadora — Moca.us)
   NUNCA bloqueia. Pré-migration (sem organizações) nada bloqueia,
   salvo BILLING_ENFORCE=1 explícito no ambiente.

   Cobrança (gateway) fica separada da regra de acesso: o webhook
   só grava status/evento; quem decide bloquear é avaliarAcesso.
   ══════════════════════════════════════════════════════════════ */

export type PlanoId = 'essencial' | 'pro'

export type LimitesPlano = {
  membros: number      // pessoas com login na loja (inclui o dono)
  produtos: number     // itens de estoque cadastrados
  clientes: number     // clientes cadastrados
  iaMes: number        // chamadas de IA do painel por mês (chat/consultora/gerente)
}

export const PLANOS: Record<PlanoId, { nome: string; preco: number; descricao: string; limites: LimitesPlano }> = {
  essencial: {
    nome: 'Essencial', preco: 97,
    descricao: 'Oportunidades do dia, plano de vendas, atendimento e importação.',
    limites: { membros: 2, produtos: 500, clientes: 1000, iaMes: 300 },
  },
  pro: {
    nome: 'Pro', preco: 197,
    descricao: 'Tudo do Essencial + Consultora de Campanhas, automações e aprendizado.',
    limites: { membros: 10, produtos: 5000, clientes: 10000, iaMes: 3000 },
  },
}

/* Trial usa limites do Pro (loja nova experimenta tudo). */
export function limitesDoPlano(plano: PlanoId | null, status?: string): LimitesPlano {
  if (status === 'trial' || !plano) return PLANOS.pro.limites
  return PLANOS[plano].limites
}

export type StatusAssinatura = 'trial' | 'ativa' | 'inadimplente' | 'cancelada' | 'suspensa'

export type Assinatura = {
  user_id: string
  organization_id?: string | null
  plano: PlanoId | null
  status: StatusAssinatura
  trial_ate: string
  gateway: string | null
  gateway_sub_id: string | null
  proximo_vencimento: string | null
  isento?: boolean | null
  suspensa_em?: string | null
  cancelada_em?: string | null
  atualizado_em?: string | null
}

/* Gateway configurado? (chaves no ambiente) */
export function cobrancaConfigurada(): boolean {
  return !!(process.env.MP_ACCESS_TOKEN && process.env.MP_ACCESS_TOKEN.trim())
}

/* Trava manual antiga: força enforcement mesmo sem organização. */
export function billingEnforce(): boolean {
  return process.env.BILLING_ENFORCE === '1'
}

export const CARENCIA_TRIAL_DIAS = 3
export const CARENCIA_INADIMPLENTE_DIAS = 7

const DIA = 86400000

export type AvaliacaoAcesso = {
  ativo: boolean           // pode usar o app
  bloqueado: boolean       // enforcement ligado + sem acesso
  emTrial: boolean
  diasTrial: number
  emCarencia: boolean      // venceu, mas ainda dentro da carência
  diasCarencia: number
  motivo: 'isento' | 'ativa' | 'trial' | 'carencia' | 'trial_vencido' | 'inadimplente' | 'cancelada' | 'suspensa' | 'sem_assinatura'
  rotulo: string
}

/* Decide acesso a partir da assinatura. Puro/testável.
   `enforce` = esta loja está sujeita a bloqueio (tem organização
   não-isenta, ou BILLING_ENFORCE=1). Isento nunca bloqueia. */
export function avaliarAcesso(
  a: Assinatura | null,
  opts: { isento?: boolean; enforce?: boolean; agora?: number } = {},
): AvaliacaoAcesso {
  const agora = opts.agora ?? Date.now()
  const enforce = opts.enforce ?? billingEnforce()
  const base = { emTrial: false, diasTrial: 0, emCarencia: false, diasCarencia: 0 }

  if (opts.isento || a?.isento) {
    return { ...base, ativo: true, bloqueado: false, motivo: 'isento', rotulo: 'Plano fundador' }
  }
  if (!a) {
    /* Sem linha: loja legada/pré-migration não trava; loja nova com
       enforcement precisa de assinatura (garantirAssinatura cria trial). */
    return { ...base, ativo: !enforce, bloqueado: enforce, emTrial: !enforce, diasTrial: 14, motivo: 'sem_assinatura', rotulo: 'Teste grátis' }
  }

  const trialMs = new Date(a.trial_ate).getTime()
  const vencMs = a.proximo_vencimento ? new Date(a.proximo_vencimento).getTime() : null

  switch (a.status) {
    case 'ativa': {
      if (vencMs && vencMs + CARENCIA_INADIMPLENTE_DIAS * DIA < agora) {
        return { ...base, ativo: false, bloqueado: enforce, motivo: 'inadimplente', rotulo: 'Pagamento vencido' }
      }
      const emCarencia = !!vencMs && vencMs < agora
      return {
        ...base, ativo: true, bloqueado: false, emCarencia,
        diasCarencia: emCarencia ? Math.max(0, Math.ceil((vencMs + CARENCIA_INADIMPLENTE_DIAS * DIA - agora) / DIA)) : 0,
        motivo: emCarencia ? 'carencia' : 'ativa',
        rotulo: `Plano ${a.plano ? PLANOS[a.plano].nome : 'ativo'}`,
      }
    }
    case 'trial': {
      if (trialMs > agora) {
        const dias = Math.max(0, Math.ceil((trialMs - agora) / DIA))
        return { ...base, ativo: true, bloqueado: false, emTrial: true, diasTrial: dias, motivo: 'trial', rotulo: `Teste grátis — ${dias} dia${dias === 1 ? '' : 's'} restante${dias === 1 ? '' : 's'}` }
      }
      if (trialMs + CARENCIA_TRIAL_DIAS * DIA > agora) {
        const dias = Math.max(0, Math.ceil((trialMs + CARENCIA_TRIAL_DIAS * DIA - agora) / DIA))
        return { ...base, ativo: true, bloqueado: false, emCarencia: true, diasCarencia: dias, motivo: 'carencia', rotulo: `Teste encerrado — assine em ${dias} dia${dias === 1 ? '' : 's'} pra não pausar` }
      }
      return { ...base, ativo: false, bloqueado: enforce, motivo: 'trial_vencido', rotulo: 'Teste encerrado' }
    }
    case 'inadimplente': {
      const referencia = vencMs ?? (a.atualizado_em ? new Date(a.atualizado_em).getTime() : agora)
      if (referencia + CARENCIA_INADIMPLENTE_DIAS * DIA > agora) {
        const dias = Math.max(0, Math.ceil((referencia + CARENCIA_INADIMPLENTE_DIAS * DIA - agora) / DIA))
        return { ...base, ativo: true, bloqueado: false, emCarencia: true, diasCarencia: dias, motivo: 'carencia', rotulo: `Pagamento pendente — regularize em ${dias} dia${dias === 1 ? '' : 's'}` }
      }
      return { ...base, ativo: false, bloqueado: enforce, motivo: 'inadimplente', rotulo: 'Pagamento pendente' }
    }
    case 'cancelada': {
      /* Cancelou mas pagou o mês: usa até o vencimento. */
      if (vencMs && vencMs > agora) {
        return { ...base, ativo: true, bloqueado: false, motivo: 'cancelada', rotulo: 'Assinatura cancelada — acesso até o fim do período pago' }
      }
      return { ...base, ativo: false, bloqueado: enforce, motivo: 'cancelada', rotulo: 'Assinatura cancelada' }
    }
    case 'suspensa':
      return { ...base, ativo: false, bloqueado: enforce, motivo: 'suspensa', rotulo: 'Assinatura suspensa' }
  }
}

export type StatusResumo = AvaliacaoAcesso

/* Compat: resumo pra tela de assinatura (sem enforcement forçado). */
export function resumoAssinatura(a: Assinatura | null, opts: { isento?: boolean } = {}): StatusResumo {
  return avaliarAcesso(a, { isento: opts.isento, enforce: billingEnforce() })
}

/* Dunning: o que o cron diário deve fazer com esta assinatura. */
export type AcaoDunning = 'nenhuma' | 'avisar' | 'suspender' | 'reativar'
export function avaliarDunning(a: Assinatura, opts: { isento?: boolean; agora?: number } = {}): AcaoDunning {
  if (opts.isento || a.isento) return 'nenhuma'
  const acesso = avaliarAcesso(a, { enforce: true, agora: opts.agora })
  if (!acesso.ativo && a.status !== 'suspensa' && a.status !== 'cancelada') return 'suspender'
  if (acesso.emCarencia) return 'avisar'
  if (acesso.ativo && a.status === 'suspensa') return 'reativar'
  return 'nenhuma'
}

/* Garante uma linha de assinatura pro usuário (cria em trial se não existir). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function garantirAssinatura(admin: any, userId: string, organizationId?: string | null, isento = false): Promise<Assinatura> {
  const { data } = await admin.from('assinaturas').select('*').eq('user_id', userId).maybeSingle()
  if (data) return data as Assinatura
  const insert: Record<string, unknown> = { user_id: userId }
  if (organizationId) insert.organization_id = organizationId
  if (isento) insert.isento = true
  const { data: nova, error } = await admin.from('assinaturas').insert(insert).select('*').single()
  if (error && tabelaAusente(error)) {
    // pré-migration: colunas novas não existem
    const { data: legada } = await admin.from('assinaturas').insert({ user_id: userId }).select('*').single()
    return legada as Assinatura
  }
  return nova as Assinatura
}

/* Histórico de billing (assinatura_eventos) — best-effort, nunca
   derruba o fluxo principal; pré-migration simplesmente não grava. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function registrarEventoAssinatura(admin: any, userId: string, tipo: string, detalhe?: Record<string, unknown>): Promise<void> {
  try {
    await admin.from('assinatura_eventos').insert({ user_id: userId, tipo, detalhe: detalhe ?? null })
  } catch { /* histórico é secundário */ }
}

/* Acesso da loja (tenant) com enforcement real:
   - organização isenta/fundadora → sempre ativo;
   - organização existe → enforcement ligado pra ela;
   - sem organização (pré-migration/legado) → só BILLING_ENFORCE=1;
   - organização bloqueada pelo admin global → bloqueado. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function verificarAcessoLoja(admin: any, tenantId: string, opts: { isentoContexto?: boolean } = {}): Promise<AvaliacaoAcesso & { assinatura: Assinatura | null }> {
  let isento = opts.isentoContexto === true
  let temOrganizacao = false
  let bloqueadaAdmin = false
  const { data: org, error: erroOrg } = await admin
    .from('organizations').select('id, status, isento').eq('owner_user_id', tenantId).maybeSingle()
  if (!erroOrg && org) {
    temOrganizacao = true
    isento = isento || org.isento === true
    bloqueadaAdmin = org.status === 'bloqueada'
  }
  const { data: ass } = await admin.from('assinaturas').select('*').eq('user_id', tenantId).maybeSingle()
  const assinatura = (ass ?? null) as Assinatura | null
  if (bloqueadaAdmin && !isento) {
    return {
      ativo: false, bloqueado: true, emTrial: false, diasTrial: 0, emCarencia: false, diasCarencia: 0,
      motivo: 'suspensa', rotulo: 'Loja bloqueada pela plataforma — fale com o suporte', assinatura,
    }
  }
  const avaliacao = avaliarAcesso(assinatura, { isento, enforce: temOrganizacao || billingEnforce() })
  return { ...avaliacao, assinatura }
}
