const INSTANCE     = process.env.ZAPI_INSTANCE_ID
const TOKEN        = process.env.ZAPI_TOKEN
const CLIENT_TOKEN = process.env.ZAPI_CLIENT_TOKEN?.replace(/^﻿/, '').trim()

const META_PHONE_ID    = process.env.META_PHONE_NUMBER_ID
const META_TOKEN       = process.env.META_ACCESS_TOKEN?.replace(/^﻿/, '').trim()
const META_API_VERSION = process.env.META_API_VERSION || 'v21.0'
const PROVIDER_GLOBAL  = (process.env.WHATSAPP_PROVIDER || 'zapi') as WhatsAppProvider

/* Provedor de WhatsApp por loja. 'meta' = Cloud API oficial (sem risco
   de ban, mas mensagens fora da janela de 24h exigem template aprovado);
   'zapi' = gateway não-oficial (legado). */
export type WhatsAppProvider = 'zapi' | 'meta'

/* Credenciais por loja (multi-tenant). Se a loja não tiver as próprias,
   cai no env global (a loja original / Moca).
   Os campos Z-API ficam no topo por retrocompat (call sites antigos). */
export type ZapiCreds = {
  instanceId?: string | null
  token?: string | null
  clientToken?: string | null
}
export type MetaCreds = {
  phoneNumberId?: string | null
  accessToken?: string | null
  wabaId?: string | null
}
export type WhatsAppCreds = ZapiCreds & {
  provider?: WhatsAppProvider | null
  meta?: MetaCreds
}

/* Credencial do env global é da loja ORIGINAL. Ela só pode completar
   envio do caminho legado (quem chama sem creds E sem userId, resolvido
   pra loja original em credsPadrao). Loja identificada sem credencial
   própria NUNCA envia pelo número de outra loja: falta credencial, para. */
function resolverCreds(creds?: ZapiCreds, permitirEnvGlobal = false) {
  const instance = creds?.instanceId?.trim() || (permitirEnvGlobal ? INSTANCE : undefined)
  const token = creds?.token?.trim() || (permitirEnvGlobal ? TOKEN : undefined)
  const clientToken = (creds?.clientToken ?? (permitirEnvGlobal ? CLIENT_TOKEN : undefined))?.replace(/^﻿/, '').trim()
  return { instance, token, clientToken }
}

function resolverMeta(meta?: MetaCreds, permitirEnvGlobal = false) {
  const phoneNumberId = meta?.phoneNumberId?.trim() || (permitirEnvGlobal ? META_PHONE_ID : undefined)
  const accessToken = (meta?.accessToken ?? (permitirEnvGlobal ? META_TOKEN : undefined))?.replace(/^﻿/, '').trim()
  return { phoneNumberId, accessToken }
}

/* true só no caminho legado: ninguém disse de qual loja é o envio. */
function caminhoLegadoSemLoja(creds?: WhatsAppCreds, userId?: string): boolean {
  return !creds && !userId
}

type SendOptions = { phone: string; message: string; creds?: WhatsAppCreds; userId?: string; contextMessageId?: string }

/* ══════════════════════════════════════════════════════════════
   NORMALIZAÇÃO ÚNICA DE TELEFONE BR — usar SEMPRE que criar/buscar
   contato por telefone. Sem isso, a campanha criava o contato sem o
   9º dígito e a resposta do cliente (que vem COM o 9) caía em outro
   contato → conversa rachava em dois (caso Adriane).
   Formato canônico: 55 + DDD + 9 + 8 dígitos (13 dígitos).
   ══════════════════════════════════════════════════════════════ */
/* Primeiro nome "limpo" pra usar em mensagem ao cliente. Cadastro só com email
   (ex: membros do Clube) deixa o email no campo nome — nunca mostrar isso. */
export function primeiroNome(nome?: string | null, fallback = ''): string {
  const n = (nome ?? '').trim()
  if (!n || n.includes('@')) return fallback
  return n.split(/\s+/)[0]
}

/* Cadastro de importação em massa às vezes vem TUDO MAIÚSCULO -- no template
   fica estranho ("Oi, AMANDA!"). Normaliza pra "Amanda" antes de preencher
   a variável. Só a primeira letra maiúscula; o resto do nome minúsculo. */
export function capitalizarPrimeiroNome(nome?: string | null, fallback = ''): string {
  const n = primeiroNome(nome, fallback)
  if (!n) return n
  return n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1).toLocaleLowerCase('pt-BR')
}

export function normalizarTelefoneBR(raw: string): string {
  const d = String(raw ?? '').replace(/\D/g, '')
  const with55 = d.startsWith('55') ? d : `55${d}`
  /* 55 + 2 DDD + 8 dígitos começando em 6-9 (celular sem o 9) → insere o 9 */
  return with55.length === 12 && /^55\d{2}[6-9]/.test(with55)
    ? `${with55.slice(0, 4)}9${with55.slice(4)}`
    : with55
}

/* Credenciais da loja original, lidas do banco quem chama não passa as
   suas. Sem isto, todo handler que envia sem creds caía no Z-API do env
   — a Z-API aceitava o POST e devolvia OK, então a resposta era gravada
   no histórico mas NUNCA chegava no WhatsApp (instância desconectada).
   Cache curto porque isso roda no caminho de cada envio. */
const CREDS_CACHE_MS = 60_000
let credsCache: { at: number; creds: WhatsAppCreds | undefined } | null = null

async function credsPadrao(): Promise<WhatsAppCreds | undefined> {
  if (credsCache && Date.now() - credsCache.at < CREDS_CACHE_MS) return credsCache.creds
  let creds: WhatsAppCreds | undefined
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    const uid = (process.env.WHATSAPP_USER_ID ?? '').replace(/^﻿/, '').trim()
    if (url && key && uid) {
      /* import dinâmico: mantém supabase/loja fora de bundle de cliente */
      const [{ createClient }, { getLoja }] = await Promise.all([
        import('@supabase/supabase-js'),
        import('@/lib/loja'),
      ])
      creds = (await getLoja(createClient(url, key), uid))?.creds
    }
  } catch { creds = undefined }
  credsCache = { at: Date.now(), creds }
  return creds
}

/* Credenciais da loja DONA da mensagem (multi-tenant). Sempre que houver
   um userId em mãos, use-o — assim cada loja envia pelo SEU WhatsApp, e não
   pela loja global do env. Sem userId, cai no padrão (retrocompat). */
const credsPorUsuarioCache = new Map<string, { at: number; creds: WhatsAppCreds | undefined }>()
async function credsPara(userId?: string): Promise<WhatsAppCreds | undefined> {
  if (!userId) return credsPadrao()
  const cached = credsPorUsuarioCache.get(userId)
  if (cached && Date.now() - cached.at < CREDS_CACHE_MS) return cached.creds
  let creds: WhatsAppCreds | undefined
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (url && key) {
      const [{ createClient }, { getLoja }] = await Promise.all([
        import('@supabase/supabase-js'),
        import('@/lib/loja'),
      ])
      creds = (await getLoja(createClient(url, key), userId))?.creds
    }
  } catch { creds = undefined }
  // Sem fallback pro env global: loja sem WhatsApp NÃO envia pela loja de outro.
  credsPorUsuarioCache.set(userId, { at: Date.now(), creds })
  return creds
}

export async function sendWhatsAppMessage({ phone, message, creds, userId, contextMessageId }: SendOptions): Promise<{ messageId?: string }> {
  const legado = caminhoLegadoSemLoja(creds, userId)
  const efetivas = creds ?? await credsPara(userId)
  if (userId && !efetivas) throw new Error('WhatsApp não configurado para esta loja.')
  const provider = efetivas?.provider || (legado ? PROVIDER_GLOBAL : 'meta')
  const number = normalizarTelefoneBR(phone)
  if (provider === 'meta') return sendViaMeta(number, message, efetivas?.meta, contextMessageId, legado)
  return sendViaZapi(number, message, efetivas, legado)
}

/* Reage a uma mensagem com emoji (só Meta). emoji vazio remove a reação. */
export async function reactWhatsApp({ phone, messageId, emoji, creds, userId }: { phone: string; messageId: string; emoji: string; creds?: WhatsAppCreds; userId?: string }): Promise<{ ok: boolean }> {
  const efetivas = creds ?? await credsPara(userId)
  const { phoneNumberId, accessToken } = resolverMeta(efetivas?.meta, caminhoLegadoSemLoja(creds, userId))
  if (!phoneNumberId || !accessToken) throw new Error('Meta WhatsApp não configurada.')
  const number = normalizarTelefoneBR(phone)
  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: number,
      type: 'reaction', reaction: { message_id: messageId, emoji },
    }),
  })
  if (!res.ok) throw new Error(`Meta reação erro ${res.status}: ${await res.text()}`)
  return { ok: true }
}

/* ── Envio via Z-API (gateway não-oficial / legado) ─────────── */
async function sendViaZapi(number: string, message: string, creds?: ZapiCreds, permitirEnvGlobal = false): Promise<{ messageId?: string }> {
  const { instance, token, clientToken } = resolverCreds(creds, permitirEnvGlobal)
  if (!instance || !token) {
    throw new Error('Z-API não configurada. Verifique ZAPI_INSTANCE_ID e ZAPI_TOKEN.')
  }
  if (!clientToken) {
    throw new Error('Z-API não configurada. Verifique ZAPI_CLIENT_TOKEN.')
  }

  const res = await fetch(`https://api.z-api.io/instances/${instance}/token/${token}/send-text`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Client-Token': clientToken,
    },
    body: JSON.stringify({ phone: number, message }),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Z-API erro ${res.status}: ${body}`)
  }

  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messageId ?? data?.zaapId ?? data?.id ?? undefined }
}

/* ── Envio via Meta Cloud API (oficial) ─────────────────────────
   Texto livre só funciona DENTRO da janela de 24h desde a última
   mensagem do cliente. Fora disso, a Meta rejeita — é preciso um
   template aprovado (ver sendWhatsAppTemplate). */
async function sendViaMeta(number: string, message: string, meta?: MetaCreds, contextMessageId?: string, permitirEnvGlobal = false): Promise<{ messageId?: string }> {
  const { phoneNumberId, accessToken } = resolverMeta(meta, permitirEnvGlobal)
  if (!phoneNumberId || !accessToken) {
    throw new Error('Meta WhatsApp não configurada. Verifique META_PHONE_NUMBER_ID e META_ACCESS_TOKEN.')
  }

  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: number,
      ...(contextMessageId ? { context: { message_id: contextMessageId } } : {}),
      type: 'text',
      text: { preview_url: false, body: message },
    }),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Meta erro ${res.status}: ${body}`)
  }

  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

/* ══════════════════════════════════════════════════════════════
   IMAGEM — foto do produto na oferta (só janela aberta / provider meta)

   A Meta manda imagem por URL PÚBLICA (image.link) com legenda. Fora da
   janela de 24h não dá pra mandar imagem livre (precisaria template com
   header de imagem) — então o disparo só anexa foto pra quem está quente.
   ══════════════════════════════════════════════════════════════ */
export type ImageOptions = { phone: string; imageUrl: string; caption?: string; creds?: WhatsAppCreds; userId?: string }

export async function sendWhatsAppImage({ phone, imageUrl, caption, creds, userId }: ImageOptions): Promise<{ messageId?: string }> {
  const legado = caminhoLegadoSemLoja(creds, userId)
  const efetivas = creds ?? await credsPara(userId)
  if (userId && !efetivas) throw new Error('WhatsApp não configurado para esta loja.')
  const provider = efetivas?.provider || (legado ? PROVIDER_GLOBAL : 'meta')
  const number = normalizarTelefoneBR(phone)
  if (provider === 'meta') return sendViaMetaImage(number, imageUrl, caption, efetivas?.meta, legado)
  return sendViaZapiImage(number, imageUrl, caption, efetivas, legado)
}

async function sendViaMetaImage(number: string, imageUrl: string, caption: string | undefined, meta?: MetaCreds, permitirEnvGlobal = false): Promise<{ messageId?: string }> {
  const { phoneNumberId, accessToken } = resolverMeta(meta, permitirEnvGlobal)
  if (!phoneNumberId || !accessToken) throw new Error('Meta WhatsApp não configurada.')
  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: number,
      type: 'image', image: { link: imageUrl, ...(caption ? { caption } : {}) },
    }),
  })
  if (!res.ok) throw new Error(`Meta imagem erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

async function sendViaZapiImage(number: string, imageUrl: string, caption: string | undefined, creds?: ZapiCreds, permitirEnvGlobal = false): Promise<{ messageId?: string }> {
  const { instance, token, clientToken } = resolverCreds(creds, permitirEnvGlobal)
  if (!instance || !token || !clientToken) throw new Error('Z-API não configurada.')
  const res = await fetch(`https://api.z-api.io/instances/${instance}/token/${token}/send-image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Client-Token': clientToken },
    body: JSON.stringify({ phone: number, image: imageUrl, caption: caption ?? '' }),
  })
  if (!res.ok) throw new Error(`Z-API imagem erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messageId ?? data?.zaapId ?? data?.id ?? undefined }
}

/* ══════════════════════════════════════════════════════════════
   VÍDEO — mesmo esquema da imagem: URL pública + legenda. Só na janela
   de 24h; Meta limita vídeo a 16MB. ══════════════════════════════ */
export type VideoOptions = { phone: string; videoUrl: string; caption?: string; creds?: WhatsAppCreds; userId?: string }

export async function sendWhatsAppVideo({ phone, videoUrl, caption, creds, userId }: VideoOptions): Promise<{ messageId?: string }> {
  const legado = caminhoLegadoSemLoja(creds, userId)
  const efetivas = creds ?? await credsPara(userId)
  if (userId && !efetivas) throw new Error('WhatsApp não configurado para esta loja.')
  const provider = efetivas?.provider || (legado ? PROVIDER_GLOBAL : 'meta')
  const number = normalizarTelefoneBR(phone)
  if (provider === 'meta') return sendViaMetaVideo(number, videoUrl, caption, efetivas?.meta, legado)
  return sendViaZapiVideo(number, videoUrl, caption, efetivas, legado)
}

async function sendViaMetaVideo(number: string, videoUrl: string, caption: string | undefined, meta?: MetaCreds, permitirEnvGlobal = false): Promise<{ messageId?: string }> {
  const { phoneNumberId, accessToken } = resolverMeta(meta, permitirEnvGlobal)
  if (!phoneNumberId || !accessToken) throw new Error('Meta WhatsApp não configurada.')
  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: number,
      type: 'video', video: { link: videoUrl, ...(caption ? { caption } : {}) },
    }),
  })
  if (!res.ok) throw new Error(`Meta vídeo erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

async function sendViaZapiVideo(number: string, videoUrl: string, caption: string | undefined, creds?: ZapiCreds, permitirEnvGlobal = false): Promise<{ messageId?: string }> {
  const { instance, token, clientToken } = resolverCreds(creds, permitirEnvGlobal)
  if (!instance || !token || !clientToken) throw new Error('Z-API não configurada.')
  const res = await fetch(`https://api.z-api.io/instances/${instance}/token/${token}/send-video`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Client-Token': clientToken },
    body: JSON.stringify({ phone: number, video: videoUrl, caption: caption ?? '' }),
  })
  if (!res.ok) throw new Error(`Z-API vídeo erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messageId ?? data?.zaapId ?? data?.id ?? undefined }
}

/* ══════════════════════════════════════════════════════════════
   ÁUDIO — nota de voz. A Meta renderiza como nota de voz (bolha com
   onda) quando o arquivo é OGG com codec Opus; a conversão pro formato
   certo acontece no navegador antes do upload (ver WhatsAppClient).

   NÃO enviar por link: em 2026-12-17 o áudio do dono pra Denise falhou
   com 131053 ("uploaded with mimetype as audio/ogg; codecs=opus,
   however on processing it is of type application/octet-stream"),
   mesmo o arquivo sendo OGG/Opus válido -- o storage serve
   Content-Type "audio/ogg" (sem o parâmetro codecs) e a Meta não
   reconhece o arquivo ao buscar pelo link. O caminho certo é subir a
   mídia direto pra Meta declarando o tipo completo e enviar pelo ID
   com voice:true; se o arquivo estiver ruim, o erro volta na hora do
   upload, não como "falhou" depois na conversa.
   ══════════════════════════════════════════════════════════════ */
export const TIPO_AUDIO_META = 'audio/ogg; codecs=opus'

/* Confere a assinatura do contêiner: página OggS com OpusHead logo no
   começo. Sem isso, não adianta declarar o tipo pra Meta. */
export function ehOggOpus(bytes: Uint8Array): boolean {
  if (bytes.length < 32) return false
  const cabeca = new TextDecoder('latin1').decode(bytes.subarray(0, 64))
  return cabeca.startsWith('OggS') && cabeca.includes('OpusHead')
}
export type AudioOptions = { phone: string; audioUrl: string; creds?: WhatsAppCreds; userId?: string }

export async function sendWhatsAppAudio({ phone, audioUrl, creds, userId }: AudioOptions): Promise<{ messageId?: string }> {
  const efetivas = creds ?? await credsPara(userId)
  const provider = efetivas?.provider || PROVIDER_GLOBAL
  const number = normalizarTelefoneBR(phone)
  if (provider === 'meta') return sendViaMetaAudio(number, audioUrl, efetivas?.meta)
  return sendViaZapiAudio(number, audioUrl, efetivas)
}

async function sendViaMetaAudio(number: string, audioUrl: string, meta?: MetaCreds): Promise<{ messageId?: string }> {
  const { phoneNumberId, accessToken } = resolverMeta(meta)
  if (!phoneNumberId || !accessToken) throw new Error('Meta WhatsApp não configurada.')

  /* Baixa o OGG que o navegador subiu, confere a assinatura e sobe a
     mídia direto pra Meta com o tipo completo -- enviar por link faz a
     Meta buscar no storage, que serve "audio/ogg" sem codecs, e ela
     recusa com 131053 mesmo o arquivo estando válido. */
  const arquivo = await fetch(audioUrl)
  if (!arquivo.ok) throw new Error(`Não consegui baixar o áudio gravado (${arquivo.status}).`)
  const bytes = new Uint8Array(await arquivo.arrayBuffer())
  if (!ehOggOpus(bytes)) throw new Error('O áudio gravado não saiu em OGG/Opus válido. Grava de novo.')

  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', TIPO_AUDIO_META)
  form.append('file', new Blob([bytes], { type: TIPO_AUDIO_META }), 'audio.ogg')
  const up = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  })
  if (!up.ok) throw new Error(`Meta upload de áudio erro ${up.status}: ${await up.text()}`)
  const mediaId = (await up.json().catch(() => ({})))?.id
  if (!mediaId) throw new Error('Meta não devolveu o ID da mídia do áudio.')

  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: number,
      type: 'audio', audio: { id: mediaId, voice: true },
    }),
  })
  if (!res.ok) throw new Error(`Meta áudio erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

async function sendViaZapiAudio(number: string, audioUrl: string, creds?: ZapiCreds): Promise<{ messageId?: string }> {
  const { instance, token, clientToken } = resolverCreds(creds)
  if (!instance || !token || !clientToken) throw new Error('Z-API não configurada.')
  const res = await fetch(`https://api.z-api.io/instances/${instance}/token/${token}/send-audio`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Client-Token': clientToken },
    body: JSON.stringify({ phone: number, audio: audioUrl }),
  })
  if (!res.ok) throw new Error(`Z-API áudio erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messageId ?? data?.zaapId ?? data?.id ?? undefined }
}

/* ── DOCUMENTO (Meta) — PDF/arquivo por URL pública, dentro da janela ── */
export type DocumentoOptions = { phone: string; documentUrl: string; filename?: string; caption?: string; creds?: WhatsAppCreds; userId?: string }
export async function sendWhatsAppDocument({ phone, documentUrl, filename, caption, creds, userId }: DocumentoOptions): Promise<{ messageId?: string }> {
  const efetivas = creds ?? await credsPara(userId)
  const { phoneNumberId, accessToken } = resolverMeta(efetivas?.meta, caminhoLegadoSemLoja(creds, userId))
  if (!phoneNumberId || !accessToken) throw new Error('Meta WhatsApp não configurada.')
  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: normalizarTelefoneBR(phone),
      type: 'document', document: { link: documentUrl, ...(filename ? { filename } : {}), ...(caption ? { caption } : {}) },
    }),
  })
  if (!res.ok) throw new Error(`Meta documento erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

/* ══════════════════════════════════════════════════════════════
   INTERATIVAS (Meta) — botões de resposta rápida e lista

   Só funciona DENTRO da janela de 24h (mensagem livre) e só provider
   meta -- Z-API não tem equivalente oficial, então não existe variante
   sendViaZapi* aqui. Limites da própria API da Meta:
   - botões: no máximo 3, título de cada um até 20 caracteres.
   - lista: até 10 linhas (title até 24 chars, id até 200 chars).
   A resposta do cliente (toque no botão/linha) chega no webhook como
   um "interactive" -- normalizarMensagem (meta/route.ts) traduz pra um
   texto comum, então o parser do fluxo de qualificação não precisa
   saber se foi toque ou digitação. ══════════════════════════════ */
export type BotaoInterativo = { id: string; titulo: string }
export type ButtonsOptions = { phone: string; corpo: string; botoes: BotaoInterativo[]; creds?: WhatsAppCreds; userId?: string }

export async function sendWhatsAppButtons({ phone, corpo, botoes, creds, userId }: ButtonsOptions): Promise<{ messageId?: string }> {
  if (botoes.length === 0 || botoes.length > 3) throw new Error('Mensagem de botões precisa de 1 a 3 opções.')
  const efetivas = creds ?? await credsPara(userId)
  const { phoneNumberId, accessToken } = resolverMeta(efetivas?.meta)
  if (!phoneNumberId || !accessToken) throw new Error('Meta WhatsApp não configurada.')
  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: normalizarTelefoneBR(phone),
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: corpo },
        action: { buttons: botoes.map(b => ({ type: 'reply', reply: { id: b.id, title: b.titulo.slice(0, 20) } })) },
      },
    }),
  })
  if (!res.ok) throw new Error(`Meta botões erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

export type LinhaLista = { id: string; titulo: string; descricao?: string }
export type ListaOptions = { phone: string; corpo: string; textoBotao: string; linhas: LinhaLista[]; creds?: WhatsAppCreds; userId?: string }

export async function sendWhatsAppList({ phone, corpo, textoBotao, linhas, creds, userId }: ListaOptions): Promise<{ messageId?: string }> {
  if (linhas.length === 0 || linhas.length > 10) throw new Error('Mensagem de lista precisa de 1 a 10 opções.')
  const efetivas = creds ?? await credsPara(userId)
  const { phoneNumberId, accessToken } = resolverMeta(efetivas?.meta)
  if (!phoneNumberId || !accessToken) throw new Error('Meta WhatsApp não configurada.')
  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: normalizarTelefoneBR(phone),
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: corpo },
        action: {
          button: textoBotao.slice(0, 20),
          sections: [{ rows: linhas.map(l => ({ id: l.id, title: l.titulo.slice(0, 24), ...(l.descricao ? { description: l.descricao.slice(0, 72) } : {}) })) }],
        },
      },
    }),
  })
  if (!res.ok) throw new Error(`Meta lista erro ${res.status}: ${await res.text()}`)
  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

/* ── Marcar como lida (✓✓ azul) + opcional "digitando…" (só Meta) ──
   best-effort: nunca lança, é enfeite. */
export async function marcarComoLida({ messageId, creds, userId, digitando }: { messageId: string; creds?: WhatsAppCreds; userId?: string; digitando?: boolean }): Promise<void> {
  try {
    const efetivas = creds ?? await credsPara(userId)
    const { phoneNumberId, accessToken } = resolverMeta(efetivas?.meta, caminhoLegadoSemLoja(creds, userId))
    if (!phoneNumberId || !accessToken || !messageId) return
    const body: Record<string, unknown> = { messaging_product: 'whatsapp', status: 'read', message_id: messageId }
    if (digitando) body.typing_indicator = { type: 'text' }
    await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(body),
    })
  } catch { /* enfeite — silencioso */ }
}

/* ══════════════════════════════════════════════════════════════
   TEMPLATES (Meta) — abrir conversa FORA da janela de 24h

   A Meta só deixa iniciar conversa (aniversário, campanha, cadastro,
   reativação) com um template aprovado. As variáveis {{1}}, {{2}}...
   entram em `variaveis` na ORDEM. Idioma padrão pt_BR (nossos modelos).
   Só funciona com provider=meta — Z-API não tem template.
   ══════════════════════════════════════════════════════════════ */
export type TemplateOptions = {
  phone: string
  templateName: string
  variaveis?: string[]              // preenche {{1}}, {{2}}... na ordem
  imagemHeader?: string | null      // URL pública p/ template com header de imagem
  idioma?: string                   // default 'pt_BR'
  creds?: WhatsAppCreds
  userId?: string
}

/* A Meta REJEITA variável de template com quebra de linha, tab ou muitos
   espaços seguidos (erro 132000). Como a IA gera texto livre, limpamos a
   variável antes de mandar: tira quebras/tabs, colapsa espaços e corta no
   tamanho que cabe no corpo do template. Assim qualquer texto da IA "cabe". */
export function limparVariavelTemplate(v: unknown): string {
  return String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 700)
}

export async function sendWhatsAppTemplate(opts: TemplateOptions): Promise<{ messageId?: string }> {
  const creds = opts.creds ?? await credsPara(opts.userId)
  const { phoneNumberId, accessToken } = resolverMeta(creds?.meta, caminhoLegadoSemLoja(opts.creds, opts.userId))
  if (!phoneNumberId || !accessToken) {
    throw new Error('Meta WhatsApp não configurada — template exige Cloud API oficial.')
  }

  const number = normalizarTelefoneBR(opts.phone)
  const componentes: unknown[] = []
  if (opts.imagemHeader) {
    componentes.push({ type: 'header', parameters: [{ type: 'image', image: { link: opts.imagemHeader } }] })
  }
  if (opts.variaveis && opts.variaveis.length > 0) {
    componentes.push({ type: 'body', parameters: opts.variaveis.map(v => ({ type: 'text', text: limparVariavelTemplate(v) })) })
  }

  const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: number,
      type: 'template',
      template: {
        name: opts.templateName,
        language: { code: opts.idioma ?? 'pt_BR' },
        ...(componentes.length ? { components: componentes } : {}),
      },
    }),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Meta template erro ${res.status}: ${body}`)
  }

  const data = await res.json().catch(() => ({}))
  return { messageId: data?.messages?.[0]?.id ?? undefined }
}

/* ══════════════════════════════════════════════════════════════
   CONTROLE DE ORIGEM — IA vs humano

   Toda mensagem enviada pela IA é gravada com raw.origem = 'ia'.
   Mensagens manuais (UI do Terny ou celular do dono) não têm esse
   marcador. Se o dono mandou mensagem manual há pouco, ele ASSUMIU
   a conversa — a IA não pode responder por cima.
   ══════════════════════════════════════════════════════════════ */

export const JANELA_HUMANO_MINUTOS = 30

type MsgOrigem = { direcao: string; timestamp: string; raw?: unknown }

/* True se o dono (humano) mandou mensagem manual nessa conversa
   dentro da janela — a IA deve ficar em silêncio. */
export function humanoAtivoNaConversa(
  mensagens: MsgOrigem[],
  janelaMinutos: number = JANELA_HUMANO_MINUTOS,
): boolean {
  const limite = Date.now() - janelaMinutos * 60_000
  return mensagens.some(m => {
    if (m.direcao !== 'enviada') return false
    if (new Date(m.timestamp).getTime() < limite) return false
    const origem = (m.raw as { origem?: string } | null)?.origem
    /* 'porteiro' é só a saudação automática: não é humano assumindo,
       então não pausa o atendimento quando o cliente segue a conversa. */
    return origem !== 'ia' && origem !== 'porteiro'
  })
}

/* Consulta direta ao banco (para quem não tem as mensagens em mãos) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function donoAssumiuConversa(admin: any, contatoId: string): Promise<boolean> {
  const desde = new Date(Date.now() - JANELA_HUMANO_MINUTOS * 60_000).toISOString()
  const { data } = await admin
    .from('whatsapp_mensagens')
    .select('direcao, timestamp, raw')
    .eq('contato_id', contatoId)
    .eq('direcao', 'enviada')
    .gte('timestamp', desde)
    .limit(20)
  return humanoAtivoNaConversa((data ?? []) as MsgOrigem[])
}
