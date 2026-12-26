import type { WhatsAppCreds } from '@/lib/whatsapp'
import { destinoSemLojaIdentificada, fallbackLojaOriginalLigado } from '@/lib/seguranca'
import { lerSegredos } from '@/lib/segredos'

/* ══════════════════════════════════════════════════════════════
   MULTI-TENANT — resolução de loja

   Cada loja vive numa linha de loja_config (por user_id do dono =
   tenantId físico). Os crons iteram sobre todas as lojas ativas;
   o webhook resolve a loja da mensagem que chegou. WhatsApp é só
   a Cloud API oficial da Meta; o token mora em loja_segredos
   (S-08, só service_role), com fallback pra coluna legada
   enquanto a migration não entra. Sem loja identificada, para e
   registra erro (nunca chuta outra loja).
   ══════════════════════════════════════════════════════════════ */

export type Loja = {
  userId: string
  nomeLoja: string
  ownerPhone: string
  creds: WhatsAppCreds
  atendimentoAtivo: boolean   // responde cliente automaticamente?
  proativoAtivo: boolean
}

type LojaConfigRow = {
  user_id: string
  nome_loja: string | null
  owner_phone: string | null
  meta_phone_number_id: string | null
  meta_waba_id: string | null
  ativo: boolean | null
  proativo_ativo: boolean | null
  processamento_ativo: boolean | null
}

function mapLoja(c: LojaConfigRow, metaAccessToken: string | null): Loja {
  return {
    userId: c.user_id,
    nomeLoja: c.nome_loja || 'a loja',
    ownerPhone: (c.owner_phone ?? '').replace(/\D/g, ''),
    creds: {
      provider: 'meta',
      meta: {
        phoneNumberId: c.meta_phone_number_id,
        accessToken: metaAccessToken,
        wabaId: c.meta_waba_id,
      },
    },
    atendimentoAtivo: c.ativo !== false,
    proativoAtivo: c.proativo_ativo !== false,
  }
}

const COLS = 'user_id, nome_loja, owner_phone, meta_phone_number_id, meta_waba_id, ativo, proativo_ativo, processamento_ativo'

/* Loja original definida por env (retrocompat): usada quando o webhook
   não sabe de qual loja é a mensagem. */
export function lojaOriginalUserId(): string | null {
  const v = (process.env.WHATSAPP_USER_ID ?? '').replace(/^﻿/, '').trim()
  return v || null
}

/* Uma loja específica pelo user_id (tenantId) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getLoja(admin: any, userId: string): Promise<Loja | null> {
  const [{ data }, segredos] = await Promise.all([
    admin.from('loja_config').select(COLS).eq('user_id', userId).maybeSingle(),
    lerSegredos(admin, userId),
  ])
  if (!data) return null
  const loja = mapLoja(data as LojaConfigRow, segredos.meta_access_token)
  /* ownerPhone do env é o telefone do dono da loja ORIGINAL: só pode
     completar a própria loja original, nunca vazar pra outra loja. */
  if (!loja.ownerPhone && userId === lojaOriginalUserId()) {
    loja.ownerPhone = (process.env.OWNER_PHONE ?? '').replace(/\D/g, '')
  }
  return loja
}

/* Resolve a loja pelo phone_number_id que a Meta manda no webhook
   (a Meta diz qual dos MEUS números recebeu a mensagem). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getLojaByMetaPhoneId(admin: any, phoneNumberId: string): Promise<Loja | null> {
  const { data } = await admin.from('loja_config').select(COLS).eq('meta_phone_number_id', phoneNumberId).maybeSingle()
  if (data) {
    const segredos = await lerSegredos(admin, (data as LojaConfigRow).user_id)
    return mapLoja(data as LojaConfigRow, segredos.meta_access_token)
  }
  /* Número não casou com nenhuma loja: NÃO chutar a loja original —
     mensagem de uma loja cairia no atendimento/dados de outra.
     O fallback antigo só volta se for ligado explicitamente por env
     (WHATSAPP_FALLBACK_LOJA_ORIGINAL=1), ex.: enquanto a loja original
     ainda não gravou o meta_phone_number_id em loja_config. */
  if (destinoSemLojaIdentificada(fallbackLojaOriginalLigado()) === 'fallback-explicito') {
    const uid = lojaOriginalUserId()
    return uid ? getLoja(admin, uid) : null
  }
  console.error('[loja] meta_phone_number_id sem loja correspondente; mensagem ignorada', { phoneNumberId })
  return null
}

/* Todas as lojas com processamento ativo — os crons iteram sobre isso.
   Loja bloqueada pelo admin global ou suspensa por billing tem
   processamento_ativo=false (cron de dunning/admin mantém), então
   automação de loja inativa para sem código extra aqui. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function lojasAtivas(admin: any): Promise<Loja[]> {
  const { data } = await admin.from('loja_config').select(COLS).neq('processamento_ativo', false).limit(500)
  const rows = (data ?? []) as LojaConfigRow[]
  const lojas = await Promise.all(rows.map(async c => {
    const segredos = await lerSegredos(admin, c.user_id)
    return mapLoja(c, segredos.meta_access_token)
  }))
  if (lojas.length > 0) return lojas

  /* Sem nenhuma loja configurada, cron não roda pra loja inventada:
     a loja sintética antiga (creds vazias) fazia rotina cair no env
     global. Registra e para — configurar loja_config é o caminho. */
  console.error('[loja] nenhuma loja ativa em loja_config; cron sem lojas para processar')
  return []
}
