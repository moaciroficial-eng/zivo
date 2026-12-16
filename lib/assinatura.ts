/* ══════════════════════════════════════════════════════════════
   ASSINATURA (SaaS) — planos, estado e regras puras de cobrança

   Fonte única de preço: PLANOS abaixo (landing, tela de assinatura e
   checkout leem daqui). Preço muda por env sem caçar hardcode:
     NEXT_PUBLIC_PLANO_ESSENCIAL_PRECO / NEXT_PUBLIC_PLANO_PRO_PRECO
   (NEXT_PUBLIC_ porque a tela do lojista precisa mostrar o mesmo valor
   que o servidor cobra; valor inválido cai no padrão 149/249.)

   Regras que este arquivo trava:
   - status só vira "ativa" por decisão de webhook/reconciliação com o
     Mercado Pago confirmando (decidirWebhook), nunca pelo clique.
   - checkout pendente guarda plano_pendente/checkout_sub_id e NÃO mexe
     no plano/status vigente (abandonar checkout não muda nada).
   - assinatura antiga (outro gateway_sub_id) não regride a atual.
   - sem linha de assinatura NÃO é trial infinito.
   - cancelada/inadimplente têm acesso_ate honesto (fim do período pago
     ou fim da graça) e o bloqueio gracioso usa isso.
   O bloqueio real só acontece com BILLING_ENFORCE=1 (proxy.ts).
   ══════════════════════════════════════════════════════════════ */

export type PlanoId = 'essencial' | 'pro'

type Env = Record<string, string | undefined>

const PRECO_PADRAO: Record<PlanoId, number> = { essencial: 149, pro: 249 }
/* Preços antigos (pré 16/12): assinatura legada nesse valor continua válida
   no webhook, pra não derrubar quem já pagava 97/197. */
export const PRECO_LEGADO: Record<PlanoId, number> = { essencial: 97, pro: 197 }

export function precoPlano(plano: PlanoId, env: Env = process.env): number {
  const bruto = plano === 'essencial'
    ? env.NEXT_PUBLIC_PLANO_ESSENCIAL_PRECO
    : env.NEXT_PUBLIC_PLANO_PRO_PRECO
  const valor = Number(String(bruto ?? '').replace(',', '.'))
  return Number.isFinite(valor) && valor > 0 ? valor : PRECO_PADRAO[plano]
}

export const PLANOS: Record<PlanoId, { nome: string; preco: number; descricao: string; itens: string[] }> = {
  essencial: {
    nome: 'Essencial',
    preco: precoPlano('essencial'),
    descricao: 'Pra loja de 1–2 pessoas começando a vender pelo WhatsApp.',
    itens: [
      'Gestão completa: estoque, venda, crediário e condicional',
      'Atendimento com inteligência: 200 conversas/mês',
      'Transcrição de áudio dos clientes',
      '50 fotos de produto melhoradas/mês',
      '50 mensagens de campanha incluídas/mês',
      'Plano da meta semanal',
    ],
  },
  pro: {
    nome: 'Pro',
    preco: precoPlano('pro'),
    descricao: 'Pra loja familiar que quer vender pelo WhatsApp todos os dias.',
    itens: [
      'Tudo do Essencial',
      'Atendimento com inteligência: 600 conversas/mês',
      '150 fotos de produto melhoradas/mês',
      '100 mensagens de campanha incluídas/mês',
      'Plano da meta diário + agente de Compras',
      'Relatório mensal do que o Terny trouxe de venda',
    ],
  },
}

export const TRIAL_DIAS = 14
export const IMPLANTACAO_PRECO = 299

export type StatusAssinatura = 'trial' | 'ativa' | 'inadimplente' | 'cancelada'

export type Assinatura = {
  user_id: string
  plano: PlanoId | null
  status: StatusAssinatura
  trial_ate: string
  gateway: string | null
  gateway_sub_id: string | null
  proximo_vencimento: string | null
  /* Colunas da migration 20261216000005 — opcionais porque o código roda
     antes dela ser aplicada (preview e produção compartilham o banco). */
  plano_pendente?: PlanoId | null
  checkout_sub_id?: string | null
  acesso_ate?: string | null
  cancelada_em?: string | null
  isento?: boolean | null
}

/* Gateway configurado? Cobrança de verdade exige token E segredo do webhook:
   sem segredo não dá pra confiar na confirmação, então não vende. */
export function cobrancaConfigurada(env: Env = process.env): boolean {
  return !!(env.MP_ACCESS_TOKEN?.trim() && env.MP_WEBHOOK_SECRET?.trim())
}

export function billingEnforce(env: Env = process.env): boolean {
  return env.BILLING_ENFORCE === '1'
}

/* Dias de graça após falha de pagamento antes de bloquear (D-02: padrão 3,
   o Moacir muda por env BILLING_GRACE_DAYS sem deploy de código). */
export function diasGraca(env: Env = process.env): number {
  const n = Number(env.BILLING_GRACE_DAYS)
  return Number.isFinite(n) && n >= 0 && n <= 30 ? Math.floor(n) : 3
}

/* Isenção do fundador/Moca.us: env BILLING_FOUNDER_EMAILS (lista por vírgula)
   ou coluna isento=true (só service_role grava). Nunca bloquear a casa. */
export function emailIsento(email: string | null | undefined, env: Env = process.env): boolean {
  const alvo = (email ?? '').trim().toLowerCase()
  if (!alvo) return false
  return (env.BILLING_FOUNDER_EMAILS ?? '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    .includes(alvo)
}

export type EstadoAssinatura =
  | 'isento' | 'ativa' | 'trial' | 'trial_expirado'
  | 'inadimplente_graca' | 'inadimplente'
  | 'cancelada_acesso' | 'cancelada' | 'sem_assinatura'

export type StatusResumo = {
  ativo: boolean          // pode usar o app
  emTrial: boolean
  diasTrial: number       // dias restantes de teste (0 se acabou)
  bloqueado: boolean      // enforce ligado + sem acesso
  rotulo: string          // texto curto pro banner/tela
  estado: EstadoAssinatura
  acessoAte: string | null
  planoPendente: PlanoId | null
}

function ms(iso: string | null | undefined): number {
  const t = iso ? new Date(iso).getTime() : NaN
  return Number.isFinite(t) ? t : 0
}
function dataCurta(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function resumoAssinatura(
  a: Assinatura | null,
  opcoes: { agora?: number; email?: string | null; env?: Env } = {},
): StatusResumo {
  const env = opcoes.env ?? process.env
  const agora = opcoes.agora ?? Date.now()
  const enforce = billingEnforce(env)
  const base = { emTrial: false, diasTrial: 0, acessoAte: null as string | null, planoPendente: a?.plano_pendente ?? null }

  if (a?.isento || emailIsento(opcoes.email, env)) {
    return { ...base, ativo: true, bloqueado: false, estado: 'isento', rotulo: 'Plano isento (fundador)' }
  }
  if (!a) {
    /* Antes: sem linha = "trial de 14 dias" pra sempre (fail-open).
       Agora é honesto: não iniciou. Com enforce desligado ninguém trava. */
    return { ...base, ativo: false, bloqueado: enforce, estado: 'sem_assinatura', rotulo: 'Assinatura não iniciada' }
  }

  const trialMs = ms(a.trial_ate)
  const emTrial = a.status === 'trial' && trialMs > agora
  const diasTrial = emTrial ? Math.max(0, Math.ceil((trialMs - agora) / 86400000)) : 0
  const acessoMs = ms(a.acesso_ate)
  const vencMs = ms(a.proximo_vencimento)
  const gracaMs = diasGraca(env) * 86400000

  let estado: EstadoAssinatura
  let ativo: boolean
  let rotulo: string
  let acessoAte: string | null = a.acesso_ate ?? null

  if (a.status === 'ativa' && !(vencMs && vencMs + gracaMs < agora)) {
    estado = 'ativa'; ativo = true
    rotulo = `Plano ${a.plano ? PLANOS[a.plano].nome : 'ativo'}`
    acessoAte = a.proximo_vencimento ?? acessoAte
  } else if (emTrial) {
    estado = 'trial'; ativo = true
    rotulo = `Teste grátis — ${diasTrial} dia${diasTrial === 1 ? '' : 's'} restante${diasTrial === 1 ? '' : 's'}`
    acessoAte = a.trial_ate
  } else if (a.status === 'cancelada' && acessoMs > agora) {
    estado = 'cancelada_acesso'; ativo = true
    rotulo = `Cancelada — acesso até ${dataCurta(a.acesso_ate!)}`
  } else if (a.status === 'inadimplente' || a.status === 'ativa') {
    /* inadimplente, ou "ativa" com vencimento velho (webhook perdido):
       graça contada do acesso_ate gravado ou do vencimento. */
    const limite = acessoMs || (vencMs ? vencMs + gracaMs : 0)
    if (limite > agora) {
      estado = 'inadimplente_graca'; ativo = true
      acessoAte = new Date(limite).toISOString()
      rotulo = `Pagamento pendente — regularize até ${dataCurta(acessoAte)}`
    } else {
      estado = 'inadimplente'; ativo = false; rotulo = 'Pagamento pendente'
    }
  } else if (a.status === 'trial') {
    estado = 'trial_expirado'; ativo = false; rotulo = 'Teste encerrado'
  } else {
    estado = 'cancelada'; ativo = false; rotulo = 'Assinatura cancelada'
  }

  return {
    ativo, emTrial, diasTrial, bloqueado: enforce && !ativo,
    rotulo, estado, acessoAte, planoPendente: a.plano_pendente ?? null,
  }
}

/* external_reference do Mercado Pago só aceita letras/números/-/_ (máx. 64):
   "<user_id>_<plano>". Legado era só o user_id. */
export function referenciaExterna(userId: string, plano: PlanoId): string {
  return `${userId}_${plano}`
}
export function lerReferenciaExterna(ref: string | null | undefined): { userId: string; plano: PlanoId | null } | null {
  const s = (ref ?? '').trim()
  if (!s) return null
  const m = s.match(/^(.+)_(essencial|pro)$/)
  if (m) return { userId: m[1], plano: m[2] as PlanoId }
  return { userId: s, plano: null }
}

/* Dias de free_trial a pedir ao MP pra não cobrar durante o trial da casa.
   0 = cobra na autorização. */
export function diasTrialRestantes(a: Assinatura | null, agora = Date.now()): number {
  if (!a || a.status !== 'trial') return 0
  const resto = ms(a.trial_ate) - agora
  return resto > 0 ? Math.ceil(resto / 86400000) : 0
}

export type PreapprovalMp = {
  id: string
  status: string                    // pending | authorized | paused | cancelled
  externalReference?: string | null
  valor?: number | null
  moeda?: string | null
  proximoVencimento?: string | null
}

export type DecisaoWebhook =
  | { acao: 'ignorar'; motivo: string }
  | { acao: 'atualizar'; motivo: string; patch: Partial<Assinatura> & Record<string, unknown> }

/* Coração do billing: dado o estado atual e o que o MP diz (buscado na API
   do MP, nunca confiando no corpo do webhook), decide o patch — ou ignora.
   Idempotente: reaplicar a mesma decisão não muda nada além de timestamps
   que a rota grava. Webhook de assinatura antiga não regride a atual. */
export function decidirWebhook(
  atual: Assinatura | null,
  mp: PreapprovalMp,
  opcoes: { agora?: number; env?: Env } = {},
): DecisaoWebhook {
  const env = opcoes.env ?? process.env
  const agora = opcoes.agora ?? Date.now()
  if (!atual) return { acao: 'ignorar', motivo: 'sem_assinatura_local' }

  const ref = lerReferenciaExterna(mp.externalReference)
  if (!ref || ref.userId !== atual.user_id) return { acao: 'ignorar', motivo: 'referencia_de_outra_loja' }

  const ehAtual = !!atual.gateway_sub_id && atual.gateway_sub_id === mp.id
  const ehCheckout = !!atual.checkout_sub_id && atual.checkout_sub_id === mp.id
  const temOutraVigente = !!atual.gateway_sub_id && !ehAtual && atual.status === 'ativa'

  if (mp.status === 'authorized') {
    const plano = ref.plano ?? atual.plano_pendente ?? atual.plano
    if (!plano) return { acao: 'ignorar', motivo: 'plano_desconhecido' }
    /* Valor tem que bater com o plano (ou com o preço legado dele).
       Divergiu = não ativa e fica registrado; nunca ativa no escuro. */
    const esperado = [precoPlano(plano, env), PRECO_LEGADO[plano]]
    if (mp.moeda && mp.moeda !== 'BRL') return { acao: 'ignorar', motivo: 'moeda_divergente' }
    if (typeof mp.valor === 'number' && !esperado.some(v => Math.abs(v - mp.valor!) < 0.01)) {
      return { acao: 'ignorar', motivo: 'valor_divergente' }
    }
    return {
      acao: 'atualizar', motivo: 'pagamento_autorizado',
      patch: {
        status: 'ativa', plano, gateway: 'mercadopago', gateway_sub_id: mp.id,
        proximo_vencimento: mp.proximoVencimento ?? atual.proximo_vencimento,
        acesso_ate: mp.proximoVencimento ?? atual.acesso_ate ?? null,
        plano_pendente: null, checkout_sub_id: null, cancelada_em: null,
      },
    }
  }

  if (mp.status === 'pending') {
    if (ehAtual || temOutraVigente) return { acao: 'ignorar', motivo: 'pendente_de_assinatura_antiga' }
    if (atual.checkout_sub_id && !ehCheckout) return { acao: 'ignorar', motivo: 'checkout_substituido' }
    /* Só registra o checkout; status/plano vigentes não mudam. */
    return {
      acao: 'atualizar', motivo: 'checkout_pendente',
      patch: { gateway: 'mercadopago', checkout_sub_id: mp.id, plano_pendente: ref.plano ?? atual.plano_pendente ?? null },
    }
  }

  if (mp.status === 'paused' || mp.status === 'cancelled') {
    /* Só a assinatura vigente (ou o checkout pendente) pode pausar/cancelar.
       Evento atrasado de assinatura antiga é ignorado. */
    if (!ehAtual && !ehCheckout) {
      /* Legado: código antigo gravava gateway_sub_id já na criação; se não há
         nenhum id gravado, aceita o evento como sendo desta loja. */
      if (atual.gateway_sub_id || atual.checkout_sub_id) {
        return { acao: 'ignorar', motivo: 'evento_de_assinatura_antiga' }
      }
    }
    if (ehCheckout && !ehAtual) {
      /* Checkout que nunca foi pago foi cancelado/pausado: limpa o pendente,
         trial/plano vigente continuam como estavam. */
      return {
        acao: 'atualizar', motivo: 'checkout_encerrado_sem_pagamento',
        patch: { plano_pendente: null, checkout_sub_id: null },
      }
    }
    if (mp.status === 'paused') {
      const base = Math.max(ms(mp.proximoVencimento) || ms(atual.proximo_vencimento), agora)
      return {
        acao: 'atualizar', motivo: 'pagamento_pausado',
        patch: {
          status: 'inadimplente', gateway_sub_id: mp.id,
          proximo_vencimento: mp.proximoVencimento ?? atual.proximo_vencimento,
          acesso_ate: new Date(base + diasGraca(env) * 86400000).toISOString(),
          plano_pendente: null, checkout_sub_id: null,
        },
      }
    }
    /* cancelled: acesso até o fim do período já pago. */
    const fimPago = ms(mp.proximoVencimento) || ms(atual.proximo_vencimento) || ms(atual.acesso_ate)
    return {
      acao: 'atualizar', motivo: 'assinatura_cancelada',
      patch: {
        status: 'cancelada', gateway_sub_id: mp.id,
        cancelada_em: new Date(agora).toISOString(),
        acesso_ate: new Date(Math.max(fimPago, agora)).toISOString(),
        plano_pendente: null, checkout_sub_id: null,
      },
    }
  }

  return { acao: 'ignorar', motivo: `status_mp_desconhecido:${mp.status}` }
}

/* Garante uma linha de assinatura pro usuário (cria em trial se não existir).
   O relógio do trial começa aqui — primeira visita a /assinatura ou primeiro
   clique em assinar. Corrida de inserts: relê a linha vencedora. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function garantirAssinatura(admin: any, userId: string): Promise<Assinatura> {
  const { data } = await admin.from('assinaturas').select('*').eq('user_id', userId).maybeSingle()
  if (data) return data as Assinatura
  const trialAte = new Date(Date.now() + TRIAL_DIAS * 86400000).toISOString()
  const { data: nova, error } = await admin
    .from('assinaturas').insert({ user_id: userId, status: 'trial', trial_ate: trialAte })
    .select('*').single()
  if (!error && nova) return nova as Assinatura
  const { data: existente } = await admin.from('assinaturas').select('*').eq('user_id', userId).maybeSingle()
  if (existente) return existente as Assinatura
  throw error ?? new Error('Não consegui criar a assinatura.')
}
