/* Acesso servidor à tabela assinaturas (service_role — RLS só deixa o dono
   LER a própria linha; quem grava status/plano é o servidor/webhook).
   SÓ servidor. */
import { createClient } from '@supabase/supabase-js'
import { decidirWebhook, type Assinatura, type PreapprovalMp } from './assinatura'
import { logErro } from './log-erro'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function adminSupabase(): any {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
}

/* Colunas da migration 20261216000005. Preview e produção compartilham o
   banco e a migration NÃO entra sem aprovação — então o código precisa
   funcionar antes dela: se o banco ainda não tem a coluna, grava o resto
   e registra. Depois da migration, grava tudo. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const COLUNAS_NOVAS = ['plano_pendente', 'checkout_sub_id', 'acesso_ate', 'cancelada_em', 'isento']

function ehColunaAusente(erro: { code?: string; message?: string } | null): boolean {
  if (!erro) return false
  if (erro.code === 'PGRST204' || erro.code === '42703') return true
  return COLUNAS_NOVAS.some(c => (erro.message ?? '').includes(c))
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function atualizarAssinatura(admin: any, userId: string, patch: Record<string, unknown>): Promise<void> {
  const completo = { ...patch, atualizado_em: new Date().toISOString() }
  const { error } = await admin.from('assinaturas').update(completo).eq('user_id', userId)
  if (!error) return
  if (!ehColunaAusente(error)) throw error
  const reduzido = Object.fromEntries(
    Object.entries(completo).filter(([chave]) => !COLUNAS_NOVAS.includes(chave)),
  )
  await logErro('assinatura/atualizar', new Error('Migration 20261216000005 ainda não aplicada; gravando sem colunas novas'), { colunas: Object.keys(patch) }, userId)
  const { error: erro2 } = await admin.from('assinaturas').update(reduzido).eq('user_id', userId)
  if (erro2) throw erro2
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function lerAssinatura(admin: any, userId: string): Promise<Assinatura | null> {
  const { data, error } = await admin.from('assinaturas').select('*').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return (data as Assinatura) ?? null
}

/* Registro de evento do gateway (idempotência/auditoria). Tabela da migration
   20261216000005; antes dela, ausência da tabela não derruba o webhook —
   a decisão em si já é idempotente. Conflito de unicidade = duplicado. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function registrarEventoGateway(admin: any, evento: {
  eventoId: string; tipo: string; userId: string | null; resultado: string
}): Promise<'novo' | 'duplicado' | 'sem_tabela'> {
  const { error } = await admin.from('assinatura_eventos').insert({
    gateway: 'mercadopago',
    evento_id: evento.eventoId,
    tipo: evento.tipo,
    user_id: evento.userId,
    resultado: evento.resultado,
  })
  if (!error) return 'novo'
  if (error.code === '23505') return 'duplicado'
  if (error.code === 'PGRST205' || error.code === '42P01') return 'sem_tabela'
  await logErro('assinatura/evento', error, { tipo: evento.tipo }, evento.userId)
  return 'sem_tabela'
}

/* Aplica a decisão do webhook/reconciliação. Devolve o motivo (pra log/resposta). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function reconciliarPreapproval(admin: any, atual: Assinatura, mp: PreapprovalMp): Promise<string> {
  const decisao = decidirWebhook(atual, mp)
  if (decisao.acao === 'ignorar') {
    if (decisao.motivo === 'valor_divergente' || decisao.motivo === 'moeda_divergente') {
      await logErro('assinatura/webhook', new Error(`Evento ignorado: ${decisao.motivo}`), { preapproval: mp.id, valor: mp.valor }, atual.user_id)
    }
    return decisao.motivo
  }
  await atualizarAssinatura(admin, atual.user_id, decisao.patch)
  return decisao.motivo
}
