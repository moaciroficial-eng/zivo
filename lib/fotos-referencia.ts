/* ── Fotos de referência da melhoria (até 3 fotos por produto) ──
   A foto principal é a única foto de catálogo. As até 2 extras —
   uma de detalhes, uma de ângulo mostrando o tecido — ficam ligadas
   à mesma linha de biblioteca_fotos (coluna fotos_referencia), só
   como referência pra Muse montar a imagem final mais real. Elas
   não viram fotos de catálogo nem entram sozinhas na fila de
   melhoria: quem entra na fila é a foto principal (status_foto). */

export type PapelReferencia = 'detalhes' | 'tecido'

export type FotoReferencia = {
  url: string
  storage_path: string
  papel: PapelReferencia
}

/* Foto extra escolhida na tela, ainda não subida. */
export type ReferenciaPendente = {
  papel: PapelReferencia
  file: File
  preview: string
}

export const MAX_REFERENCIAS = 2

export const PAPEIS_REFERENCIA: { papel: PapelReferencia; label: string; ajuda: string }[] = [
  { papel: 'detalhes', label: 'Foto de detalhes', ajuda: 'De perto: logo, bolso, botão, estampa' },
  { papel: 'tecido', label: 'Foto do tecido', ajuda: 'Ângulo mostrando textura e caimento' },
]

/* Normaliza o que veio do banco: só itens válidos, um por papel,
   no máximo 2. Qualquer formato inesperado vira lista vazia. */
export function parseReferencias(valor: unknown): FotoReferencia[] {
  if (!Array.isArray(valor)) return []
  const vistas = new Set<PapelReferencia>()
  const refs: FotoReferencia[] = []
  for (const item of valor) {
    if (!item || typeof item !== 'object') continue
    const { url, storage_path, papel } = item as Record<string, unknown>
    if (papel !== 'detalhes' && papel !== 'tecido') continue
    if (typeof url !== 'string' || !url) continue
    if (typeof storage_path !== 'string' || !storage_path) continue
    if (vistas.has(papel)) continue
    vistas.add(papel)
    refs.push({ url, storage_path, papel })
    if (refs.length >= MAX_REFERENCIAS) break
  }
  return refs
}

/* Junta as referências já salvas com as novas: a nova ganha do
   mesmo papel (a antiga sai e o arquivo dela deve ser removido). */
export function mesclarReferencias(
  salvas: FotoReferencia[],
  novas: FotoReferencia[],
): { finais: FotoReferencia[]; substituidas: FotoReferencia[] } {
  const papeisNovos = new Set(novas.map(r => r.papel))
  const substituidas = salvas.filter(r => papeisNovos.has(r.papel))
  const finais = parseReferencias([
    ...salvas.filter(r => !papeisNovos.has(r.papel)),
    ...novas,
  ])
  return { finais, substituidas }
}

/* Erro de coluna ainda não criada (migration 20261215000002 não
   aplicada — preview compartilha o banco de produção). Nesse caso
   a foto principal salva do jeito antigo e as extras são
   descartadas com aviso, sem quebrar o fluxo. */
export function erroSemColunaReferencias(erro: { message: string } | null | undefined): boolean {
  return !!erro
    && /fotos_referencia/.test(erro.message)
    && /(does not exist|schema cache|column)/.test(erro.message)
}

/* Forma mínima do client Supabase usada aqui (browser). */
export type SupabaseStorage = {
  storage: {
    from: (bucket: string) => {
      upload: (
        path: string,
        body: Blob,
        opts: { contentType: string },
      ) => Promise<{ data: { path: string } | null; error: { message: string } | null }>
      getPublicUrl: (path: string) => { data: { publicUrl: string } }
      remove: (paths: string[]) => Promise<unknown>
    }
  }
}

/* Sobe as fotos extras pro mesmo bucket da principal. Se uma
   falhar, remove as que já subiram e relança o erro. */
export async function subirReferencias(
  supabase: SupabaseStorage,
  userId: string,
  pendentes: ReferenciaPendente[],
  compress: (file: File) => Promise<Blob>,
): Promise<FotoReferencia[]> {
  const refs: FotoReferencia[] = []
  try {
    for (const [i, pendente] of pendentes.slice(0, MAX_REFERENCIAS).entries()) {
      const compressed = await compress(pendente.file)
      const path = `${userId}/referencia-${pendente.papel}-${Date.now()}-${i}.jpg`
      const { data, error } = await supabase.storage
        .from('biblioteca')
        .upload(path, compressed, { contentType: 'image/jpeg' })
      if (error || !data) throw new Error(error?.message ?? 'Falha ao subir foto de referência')
      const { data: { publicUrl } } = supabase.storage.from('biblioteca').getPublicUrl(data.path)
      refs.push({ url: publicUrl, storage_path: data.path, papel: pendente.papel })
    }
    return refs
  } catch (e) {
    await removerArquivosReferencia(supabase, refs)
    throw e
  }
}

export async function removerArquivosReferencia(
  supabase: SupabaseStorage,
  refs: FotoReferencia[],
): Promise<void> {
  const paths = [...new Set(refs.map(r => r.storage_path).filter(Boolean))]
  if (paths.length === 0) return
  try {
    await supabase.storage.from('biblioteca').remove(paths)
  } catch {
    /* limpeza é melhor esforço: arquivo órfão não quebra o fluxo */
  }
}
