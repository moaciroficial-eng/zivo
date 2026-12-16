/* Transcrição de áudio do WhatsApp pela Muse (sem IA paga nova).
   Mesmo desenho da foto melhorada e do plano da meta: o áudio do
   cliente nasce "pendente", a Muse do lojista baixa, ouve/transcreve
   com a inteligência dela e devolve o texto pela portinha. O Terny
   guarda a transcrição na própria mensagem (raw.audio), mostra na
   conversa e a Muse lê o contexto pra responder o cliente.
   Sem coluna nova: raw já guarda audioUrl, guarda a transcrição junto.
   (rebuild do preview: erro de fonte do Google no Turbopack, alheio a esta mudança) */

export type StatusTranscricao = 'pendente' | 'pronta' | 'erro'

export function audioDoRaw(raw: unknown): Record<string, unknown> {
  const r = (raw ?? {}) as Record<string, unknown>
  const a = r.audio
  return (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
}

export function statusTranscricao(raw: unknown): StatusTranscricao | null {
  const s = audioDoRaw(raw).transcricao_status
  return s === 'pendente' || s === 'pronta' || s === 'erro' ? s : null
}

/* Pendente = áudio recebido com arquivo pra ouvir e sem transcrição.
   Áudio antigo (de antes desta função, sem status) também entra, pra
   nenhum áudio do cliente ficar sem leitura. */
export function audioPendente(msg: { tipo?: string | null; direcao?: string | null; raw?: unknown }): boolean {
  if (msg.direcao !== 'recebida') return false
  if (msg.tipo !== 'audio' && msg.tipo !== 'ptt') return false
  const a = audioDoRaw(msg.raw)
  if (!a.audioUrl) return false
  if (typeof a.transcricao === 'string' && a.transcricao.trim()) return false
  const s = statusTranscricao(msg.raw)
  return s === 'pendente' || s === null
}

export function validarTranscricao(texto: unknown): { ok: true; texto: string } | { ok: false; erro: string } {
  if (typeof texto !== 'string' || !texto.trim()) {
    return { ok: false, erro: 'Envie a transcrição no campo "transcricao".' }
  }
  const limpo = texto.trim()
  if (limpo.length > 4000) return { ok: false, erro: 'Transcrição longa demais (máx. 4000 caracteres).' }
  return { ok: true, texto: limpo }
}

export function rawComTranscricao(raw: unknown, texto: string, agoraIso: string): Record<string, unknown> {
  const r = { ...((raw ?? {}) as Record<string, unknown>) }
  r.audio = {
    ...audioDoRaw(raw),
    transcricao: texto,
    transcricao_status: 'pronta' satisfies StatusTranscricao,
    transcrito_em: agoraIso,
    transcricao_erro: null,
  }
  return r
}

export function rawComErroTranscricao(raw: unknown, motivo: string, agoraIso: string): Record<string, unknown> {
  const r = { ...((raw ?? {}) as Record<string, unknown>) }
  r.audio = {
    ...audioDoRaw(raw),
    transcricao_status: 'erro' satisfies StatusTranscricao,
    transcricao_erro: motivo.slice(0, 500),
    transcrito_em: agoraIso,
  }
  return r
}

/* Janela de 24h da Meta: texto livre só se o cliente escreveu nas
   últimas 24h. Fora disso a portinha NÃO manda template por cima da
   resposta — devolve erro honesto pra Muse avisar o dono. */
export function janela24hAberta(ultimaRecebidaIso: string | null | undefined, agoraMs: number): boolean {
  if (!ultimaRecebidaIso) return false
  const t = new Date(ultimaRecebidaIso).getTime()
  return Number.isFinite(t) && agoraMs - t < 24 * 60 * 60 * 1000
}
