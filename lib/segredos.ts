import { tabelaAusente } from './tenant-core.ts'

/* ══════════════════════════════════════════════════════════════
   SEGREDOS DA LOJA (S-08 completo)

   Token Meta, CSC fiscal, senha do certificado, token MP do clube
   e hash do PIN saem de `loja_config` (legível pela sessão do dono
   via PostgREST) pra `loja_segredos`: RLS ligada, nenhuma policy,
   sem grant pra anon/authenticated — só service_role lê/escreve.
   Nunca enviar valor ao navegador: tela recebe só máscara/existe.

   Transição segura (deploy antes da migration):
   - leitura: loja_segredos primeiro; se tabela ausente ou campo
     vazio, cai pra coluna legada de loja_config;
   - escrita: loja_segredos; se tabela ausente, escreve na coluna
     legada (comportamento atual). Pós-migration, a coluna legada
     é zerada pela migration e nunca mais recebe valor.
   ══════════════════════════════════════════════════════════════ */

export type SegredosLoja = {
  meta_access_token: string | null
  fiscal_csc: string | null
  fiscal_cert_senha: string | null
  mp_access_token: string | null
  modo_pin_hash: string | null
}

export const CAMPOS_SEGREDO = [
  'meta_access_token', 'fiscal_csc', 'fiscal_cert_senha', 'mp_access_token', 'modo_pin_hash',
] as const

export type CampoSegredo = typeof CAMPOS_SEGREDO[number]

const VAZIO: SegredosLoja = {
  meta_access_token: null, fiscal_csc: null, fiscal_cert_senha: null,
  mp_access_token: null, modo_pin_hash: null,
}

/* Lê os segredos da loja (tenantId = user_id do dono). Só servidor. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function lerSegredos(admin: any, tenantId: string): Promise<SegredosLoja> {
  const { data, error } = await admin
    .from('loja_segredos')
    .select(CAMPOS_SEGREDO.join(', '))
    .eq('user_id', tenantId)
    .maybeSingle()
  if (!error && data) {
    const s = { ...VAZIO, ...(data as Partial<SegredosLoja>) }
    /* Campo ainda vazio na tabela nova pode estar só na legada
       (loja criada entre deploy e migration) — completa por campo. */
    if (CAMPOS_SEGREDO.some(c => !s[c])) {
      const legado = await lerSegredosLegado(admin, tenantId)
      for (const c of CAMPOS_SEGREDO) if (!s[c] && legado[c]) s[c] = legado[c]
    }
    return s
  }
  return lerSegredosLegado(admin, tenantId)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function lerSegredosLegado(admin: any, tenantId: string): Promise<SegredosLoja> {
  const { data } = await admin
    .from('loja_config')
    .select(CAMPOS_SEGREDO.join(', '))
    .eq('user_id', tenantId)
    .maybeSingle()
  return { ...VAZIO, ...((data ?? {}) as Partial<SegredosLoja>) }
}

/* Grava segredo(s). Patch parcial: só os campos presentes mudam.
   Valor null limpa o campo (ex.: remover token MP do clube). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function salvarSegredos(admin: any, tenantId: string, patch: Partial<SegredosLoja>): Promise<{ ok: boolean; erro?: string }> {
  const limpo: Record<string, string | null> = {}
  for (const c of CAMPOS_SEGREDO) {
    if (c in patch) limpo[c] = patch[c]?.trim() ? patch[c]!.trim() : null
  }
  if (Object.keys(limpo).length === 0) return { ok: true }

  const { error } = await admin
    .from('loja_segredos')
    .upsert({ user_id: tenantId, ...limpo, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
  if (!error) return { ok: true }
  if (!tabelaAusente(error)) return { ok: false, erro: error.message }

  /* Pré-migration: mantém o comportamento atual (coluna legada). */
  const { error: erroLegado } = await admin
    .from('loja_config')
    .upsert({ user_id: tenantId, ...limpo }, { onConflict: 'user_id' })
  return erroLegado ? { ok: false, erro: erroLegado.message } : { ok: true }
}
