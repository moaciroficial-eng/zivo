/* ══════════════════════════════════════════════════════════════
   MÍDIA PRIVADA DE CONVERSA (S-11 completo)

   Foto/áudio/documento que o CLIENTE manda no WhatsApp não pode
   morar no bucket público `biblioteca` (quem tem a URL lê, path
   previsível). Vai pro bucket privado `conversas`, path
   `<tenantId>/<arquivo>`, e o inbox exibe via rota autenticada
   /api/whatsapp/midia/<path> (confere tenant e redireciona pra
   signed URL curta). Foto de PRODUTO continua pública (vitrine,
   template e envio pra Meta precisam de link público).

   Transição: pré-migration o bucket não existe → upload cai pro
   comportamento atual (biblioteca pública) pra não perder mídia
   do cliente; pós-migration, mídia nova nasce privada. Mídia
   antiga pública continua exibindo pela URL gravada.
   ══════════════════════════════════════════════════════════════ */

export const BUCKET_CONVERSAS = 'conversas'
export const PREFIXO_MIDIA_PRIVADA = '/api/whatsapp/midia/'

export function urlMidiaPrivada(path: string): string {
  return `${PREFIXO_MIDIA_PRIVADA}${path.split('/').map(encodeURIComponent).join('/')}`
}

/* Extrai o path do bucket a partir da URL gravada na mensagem.
   Retorna null se não for mídia privada (URL pública legada). */
export function pathMidiaPrivada(url: string | null | undefined): string | null {
  if (!url || !url.startsWith(PREFIXO_MIDIA_PRIVADA)) return null
  const path = url.slice(PREFIXO_MIDIA_PRIVADA.length).split('/').map(decodeURIComponent).join('/')
  if (!path || path.includes('..')) return null
  return path
}

/* O path pertence a esta loja? Path é <tenantId>/... — membro só
   acessa mídia da loja do contexto dele. */
export function midiaPertenceAoTenant(path: string, tenantId: string): boolean {
  return path.startsWith(`${tenantId}/`)
}

/* Sobe mídia recebida do cliente. Retorna a URL pra gravar na
   mensagem (privada, ou pública legada pré-migration), ou null. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function subirMidiaConversa(admin: any, tenantId: string, buf: Buffer, mime: string, nomeBase: string): Promise<string | null> {
  const ext = (mime.split('/')[1] || 'bin').split(';')[0].replace(/[^a-z0-9]/gi, '') || 'bin'
  const arquivo = `${Date.now()}-${nomeBase.replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}`

  const pathPrivado = `${tenantId}/${arquivo}`
  const { error: erroPrivado } = await admin.storage
    .from(BUCKET_CONVERSAS)
    .upload(pathPrivado, buf, { contentType: mime })
  if (!erroPrivado) return urlMidiaPrivada(pathPrivado)

  /* Bucket ainda não existe (pré-migration): não perde a mídia. */
  const pathPublico = `whatsapp/${tenantId}/${arquivo}`
  const { data, error } = await admin.storage
    .from('biblioteca')
    .upload(pathPublico, buf, { contentType: mime })
  if (error || !data) return null
  const { data: pub } = admin.storage.from('biblioteca').getPublicUrl(data.path)
  return pub?.publicUrl ?? null
}
