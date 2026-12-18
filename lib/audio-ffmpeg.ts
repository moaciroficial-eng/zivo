'use client'

/* Converte o áudio gravado no navegador (webm/opus no Chrome/Android,
   mp4/aac no Safari/iOS) pra OGG com codec Opus -- o único formato que a
   Meta Cloud API renderiza como nota de voz (bolha com onda) em vez de
   arquivo de áudio comum.

   Roda via ffmpeg.wasm DENTRO do navegador, não numa function serverless --
   evita depender de um binário nativo de ffmpeg rodando (ou não) dentro da
   Lambda da Vercel. O core (~8MB, wasm single-thread, sem precisar de
   cross-origin-isolation) é buscado uma vez da CDN e fica em cache do
   navegador depois disso. */

const CORE_BASE = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd'

let ffmpegPromise: Promise<import('@ffmpeg/ffmpeg').FFmpeg> | null = null

async function carregarFFmpeg() {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const { FFmpeg } = await import('@ffmpeg/ffmpeg')
      const { toBlobURL } = await import('@ffmpeg/util')
      const ffmpeg = new FFmpeg()
      await ffmpeg.load({
        coreURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm'),
      })
      return ffmpeg
    })()
  }
  return ffmpegPromise
}

function extensaoDe(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'mp4'
  if (mimeType.includes('ogg')) return 'ogg'
  return 'webm'
}

export async function converterParaOggOpus(blob: Blob): Promise<Blob> {
  const ffmpeg = await carregarFFmpeg()
  const { fetchFile } = await import('@ffmpeg/util')
  const nomeEntrada = `entrada.${extensaoDe(blob.type)}`
  const nomeWav = 'meio.wav'
  const nomeSaida = 'saida.ogg'
  await ffmpeg.writeFile(nomeEntrada, await fetchFile(blob))
  try {
    /* DOIS PASSOS, de propósito (2026-12-17, áudio pra Denise falhou de
       novo depois do upload direto pra Meta, mesmo erro 131053
       "application/octet-stream"): o mp4 fragmentado do MediaRecorder do
       Safari/iPhone carrega offset de início e micro-falhas entre
       fragmentos; convertido DIRETO pra OGG, a Meta aceita o upload mas
       derruba a mensagem na entrega. Passar pelo WAV no meio descarta a
       timeline da origem inteira, e o OGG codificado dele entrega.
       mono + 48kHz + ~32kbps + application=voip -- sempre RECODIFICA (não
       é remux): entra webm/opus (Chrome/Android) e mp4/aac (Safari/
       iPhone) e sai um OGG/Opus válido nos dois casos. */
    const codigoWav = await ffmpeg.exec(['-i', nomeEntrada, '-vn', '-ac', '1', '-ar', '48000', '-f', 'wav', nomeWav])
    if (codigoWav !== 0) throw new Error('Não consegui converter o áudio gravado. Grava de novo.')
    const codigo = await ffmpeg.exec(['-i', nomeWav, '-c:a', 'libopus', '-ar', '48000', '-ac', '1', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', nomeSaida])
    if (codigo !== 0) throw new Error('Não consegui converter o áudio gravado. Grava de novo.')
    const data = await ffmpeg.readFile(nomeSaida) as Uint8Array
    /* Só sobe se a saída for OGG/Opus de verdade (assinatura OggS +
       OpusHead); arquivo inválido declarado como ogg/opus é recusado
       pela Meta com 131053 depois, já como mensagem falhada. */
    const cabeca = new TextDecoder('latin1').decode(data.subarray(0, 64))
    if (!cabeca.startsWith('OggS') || !cabeca.includes('OpusHead')) {
      throw new Error('A conversão do áudio não gerou um OGG válido. Grava de novo.')
    }
    const copia = new Uint8Array(data.length)
    copia.set(data)
    return new Blob([copia], { type: 'audio/ogg; codecs=opus' })
  } finally {
    await ffmpeg.deleteFile(nomeEntrada).catch(() => null)
    await ffmpeg.deleteFile(nomeWav).catch(() => null)
    await ffmpeg.deleteFile(nomeSaida).catch(() => null)
  }
}
