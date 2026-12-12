'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import {
  barrasOndaAudio,
  fmtTempoAudio,
  fracaoNaBarra,
  proximaVelocidade,
  rotuloVelocidade,
  velocidadeValida,
} from '@/lib/player-audio'

/* Um áudio tocando por vez na conversa inteira: quem começa a tocar pausa
   o anterior (antes, com o player nativo do navegador, dava pra tocar
   vários ao mesmo tempo e virava bagunça). */
let audioEmReproducao: HTMLAudioElement | null = null

const CHAVE_VELOCIDADE = 'terny-audio-velocidade'

function lerVelocidadeGuardada(): number {
  try {
    return velocidadeValida(window.localStorage.getItem(CHAVE_VELOCIDADE))
  } catch {
    return 1
  }
}

type Variante = 'recebida' | 'enviada' | 'previa'

/* Cores por variante -- classes fixas pro Tailwind não podar.
   recebida/previa: balão ônix, play e onda em ouro (Fio de Ouro).
   enviada: balão ouro, play e onda em ônix pra continuar legível. */
const CORES: Record<Variante, {
  botao: string
  barraTocada: string
  barra: string
  tempo: string
  chip: string
  foco: string
  erro: string
  tentar: string
}> = {
  recebida: {
    botao: 'bg-[#C79A54] text-[#16151A] hover:bg-[#d8ac68]',
    barraTocada: 'bg-[#E0B36A]',
    barra: 'bg-zinc-600',
    tempo: 'text-zinc-400',
    chip: 'border-zinc-600 text-zinc-300 hover:border-[#C79A54] hover:text-[#F0CC88]',
    foco: 'focus-visible:ring-[#F0CC88]',
    erro: 'text-red-400',
    tentar: 'text-[#E0B36A] hover:text-[#F0CC88]',
  },
  previa: {
    botao: 'bg-[#C79A54] text-[#16151A] hover:bg-[#d8ac68]',
    barraTocada: 'bg-[#E0B36A]',
    barra: 'bg-zinc-600',
    tempo: 'text-zinc-400',
    chip: 'border-zinc-600 text-zinc-300 hover:border-[#C79A54] hover:text-[#F0CC88]',
    foco: 'focus-visible:ring-[#F0CC88]',
    erro: 'text-red-400',
    tentar: 'text-[#E0B36A] hover:text-[#F0CC88]',
  },
  enviada: {
    botao: 'bg-[#16151A] text-[#F0CC88] hover:bg-black',
    barraTocada: 'bg-[#16151A]',
    barra: 'bg-[#16151A]/30',
    tempo: 'text-[#16151A]/70',
    chip: 'border-[#16151A]/40 text-[#16151A] hover:bg-black/10',
    foco: 'focus-visible:ring-[#16151A]',
    erro: 'text-red-900',
    tentar: 'text-[#16151A] hover:text-black',
  },
}

type Props = {
  src: string
  /* Duração já conhecida (nota de voz enviada guarda duracaoSeg; a prévia da
     gravação sabe o tempo gravado). Mostra o total na hora, sem esperar o
     navegador ler o arquivo -- e segura o seek quando o formato não declara
     duração (webm gravado no navegador vem com duration=Infinity). */
  duracaoInicial?: number | null
  variante?: Variante
  className?: string
}

export default function PlayerAudio({ src, duracaoInicial, variante = 'recebida', className }: Props) {
  const cores = CORES[variante]
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const caixaRef = useRef<HTMLDivElement | null>(null)
  const arrastandoRef = useRef(false)
  const metadadosPedidosRef = useRef(false)
  const intencaoTocarRef = useRef(false)
  const seekPendenteRef = useRef<number | null>(null)
  const srcAnteriorRef = useRef(src)

  const [tocando, setTocando] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState(false)
  const [tempoAtual, setTempoAtual] = useState(0)
  const [duracao, setDuracao] = useState<number | null>(
    duracaoInicial != null && isFinite(duracaoInicial) && duracaoInicial > 0 ? duracaoInicial : null,
  )
  const [velocidade, setVelocidade] = useState(1)

  const barras = useMemo(() => barrasOndaAudio(src), [src])
  const fracao = duracao ? Math.min(1, tempoAtual / duracao) : 0

  /* Velocidade escolhida vale pros próximos áudios (igual WhatsApp). */
  useEffect(() => { setVelocidade(lerVelocidadeGuardada()) }, [])

  /* Saiu da conversa tocando: para, em vez de continuar escondido. */
  useEffect(() => {
    const el = audioRef.current
    return () => {
      if (el) {
        el.pause()
        if (audioEmReproducao === el) audioEmReproducao = null
      }
    }
  }, [])

  /* Trocou o arquivo (ex.: nova gravação na prévia): zera o player. */
  useEffect(() => {
    if (srcAnteriorRef.current === src) return
    srcAnteriorRef.current = src
    metadadosPedidosRef.current = false
    intencaoTocarRef.current = false
    seekPendenteRef.current = null
    setTocando(false)
    setCarregando(false)
    setErro(false)
    setTempoAtual(0)
    setDuracao(duracaoInicial != null && isFinite(duracaoInicial) && duracaoInicial > 0 ? duracaoInicial : null)
  }, [src, duracaoInicial])

  function pedirMetadados() {
    const el = audioRef.current
    if (!el || metadadosPedidosRef.current || intencaoTocarRef.current) return
    if (el.readyState >= 1) { metadadosPedidosRef.current = true; return }
    metadadosPedidosRef.current = true
    el.preload = 'metadata'
    el.load()
  }

  /* Só lê a duração quando o balão aparece na tela: conversa longa com
     muitos áudios não baixa metadado de todos de uma vez (egress do storage).
     Prévia da gravação é blob local, lê na hora. */
  useEffect(() => {
    if (src.startsWith('blob:') || src.startsWith('data:')) { pedirMetadados(); return }
    const caixa = caixaRef.current
    if (!caixa || typeof IntersectionObserver === 'undefined') { pedirMetadados(); return }
    const observador = new IntersectionObserver(
      entradas => {
        if (entradas.some(e => e.isIntersecting)) {
          pedirMetadados()
          observador.disconnect()
        }
      },
      { rootMargin: '200px' },
    )
    observador.observe(caixa)
    return () => observador.disconnect()
    // pedirMetadados só usa refs; rodar de novo quando o arquivo troca.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  async function tocar() {
    const el = audioRef.current
    if (!el) return
    if (audioEmReproducao && audioEmReproducao !== el) audioEmReproducao.pause()
    audioEmReproducao = el
    const v = lerVelocidadeGuardada()
    setVelocidade(v)
    el.playbackRate = v
    intencaoTocarRef.current = true
    setCarregando(true)
    try {
      await el.play()
    } catch (e) {
      /* AbortError = pausou antes de começar; não é erro pro usuário. */
      if ((e as { name?: string } | null)?.name !== 'AbortError') setErro(true)
      intencaoTocarRef.current = false
      if (el.paused) setCarregando(false)
    }
  }

  function alternar() {
    const el = audioRef.current
    if (!el || erro) return
    if (!el.paused) {
      intencaoTocarRef.current = false
      el.pause()
      return
    }
    void tocar()
  }

  function tentarDeNovo() {
    const el = audioRef.current
    if (!el) return
    setErro(false)
    metadadosPedidosRef.current = true
    el.load()
    void tocar()
  }

  function mudarVelocidade() {
    const nova = proximaVelocidade(velocidade)
    setVelocidade(nova)
    if (audioRef.current) audioRef.current.playbackRate = nova
    try { window.localStorage.setItem(CHAVE_VELOCIDADE, String(nova)) } catch { /* sem storage, vale só agora */ }
  }

  function aplicarFracao(f: number) {
    const el = audioRef.current
    if (!el) return
    if (!duracao) {
      /* Ainda não sabe a duração: guarda onde clicou e aplica quando ler. */
      seekPendenteRef.current = f
      pedirMetadados()
      return
    }
    const alvo = f * duracao
    el.currentTime = alvo
    setTempoAtual(alvo)
  }

  function fracaoDoEvento(e: ReactPointerEvent<HTMLDivElement>): number {
    const r = e.currentTarget.getBoundingClientRect()
    return fracaoNaBarra(e.clientX, r.left, r.width)
  }

  function aoTeclar(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!duracao) return
    const el = audioRef.current
    let alvo: number | null = null
    if (e.key === 'ArrowRight') alvo = Math.min(duracao, tempoAtual + 5)
    else if (e.key === 'ArrowLeft') alvo = Math.max(0, tempoAtual - 5)
    else if (e.key === 'Home') alvo = 0
    else if (e.key === 'End') alvo = duracao
    if (alvo == null) return
    e.preventDefault()
    if (el) el.currentTime = alvo
    setTempoAtual(alvo)
  }

  function aoLerMetadados() {
    const el = audioRef.current
    if (!el) return
    if (isFinite(el.duration) && el.duration > 0) {
      setDuracao(el.duration)
      if (seekPendenteRef.current != null && el.paused && !intencaoTocarRef.current) {
        const alvo = seekPendenteRef.current * el.duration
        el.currentTime = alvo
        setTempoAtual(alvo)
      }
      seekPendenteRef.current = null
    }
  }

  return (
    <div ref={caixaRef} className={`flex items-center gap-2.5 ${className ?? 'w-[min(270px,64vw)]'}`}>
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        className="hidden"
        onLoadedMetadata={aoLerMetadados}
        onDurationChange={aoLerMetadados}
        onTimeUpdate={e => setTempoAtual(e.currentTarget.currentTime)}
        onPlay={() => setTocando(true)}
        onPlaying={() => { setTocando(true); setCarregando(false) }}
        onWaiting={() => { if (intencaoTocarRef.current) setCarregando(true) }}
        onPause={() => { setTocando(false); setCarregando(false) }}
        onEnded={e => {
          intencaoTocarRef.current = false
          setTocando(false)
          setCarregando(false)
          setTempoAtual(0)
          e.currentTarget.currentTime = 0
        }}
        onError={() => {
          intencaoTocarRef.current = false
          setTocando(false)
          setCarregando(false)
          setErro(true)
        }}
      />

      <button
        type="button"
        onClick={alternar}
        disabled={erro}
        aria-label={carregando ? 'Carregando áudio' : tocando ? 'Pausar áudio' : 'Ouvir áudio'}
        className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent ${cores.botao} ${cores.foco}`}
      >
        {carregando ? (
          <svg className="animate-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-6.219-8.56" strokeLinecap="round" />
          </svg>
        ) : tocando ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="5" y="4" width="5" height="16" rx="1" />
            <rect x="14" y="4" width="5" height="16" rx="1" />
          </svg>
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="translate-x-[1px]">
            <path d="M7 4.5v15c0 .8.9 1.3 1.6.9l12-7.5c.6-.4.6-1.4 0-1.8l-12-7.5C7.9 3.2 7 3.7 7 4.5z" />
          </svg>
        )}
      </button>

      {erro ? (
        <div className="flex-1 min-w-0">
          <p className={`text-xs leading-snug ${cores.erro}`}>Não consegui carregar o áudio.</p>
          <p className="text-xs mt-0.5 flex items-center gap-3">
            <button
              type="button"
              onClick={tentarDeNovo}
              className={`font-semibold underline underline-offset-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 rounded ${cores.tentar} ${cores.foco}`}
            >
              Tentar de novo
            </button>
            {src.startsWith('http') && (
              <a
                href={src}
                target="_blank"
                rel="noopener noreferrer"
                className={`underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 rounded ${cores.tentar} ${cores.foco}`}
              >
                Abrir áudio
              </a>
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="flex-1 min-w-0">
            <div
              role="slider"
              tabIndex={0}
              aria-label="Progresso do áudio"
              aria-valuemin={0}
              aria-valuemax={duracao ? Math.round(duracao) : 0}
              aria-valuenow={Math.round(tempoAtual)}
              aria-valuetext={`${fmtTempoAudio(tempoAtual)} de ${fmtTempoAudio(duracao)}`}
              onKeyDown={aoTeclar}
              onPointerDown={e => {
                e.currentTarget.focus()
                e.currentTarget.setPointerCapture(e.pointerId)
                arrastandoRef.current = true
                aplicarFracao(fracaoDoEvento(e))
              }}
              onPointerMove={e => { if (arrastandoRef.current) aplicarFracao(fracaoDoEvento(e)) }}
              onPointerUp={() => { arrastandoRef.current = false }}
              onPointerCancel={() => { arrastandoRef.current = false }}
              className={`h-8 flex items-center gap-[2px] cursor-pointer touch-none rounded focus-visible:outline-none focus-visible:ring-2 ${cores.foco}`}
            >
              {barras.map((altura, i) => (
                <span
                  key={i}
                  aria-hidden="true"
                  className={`flex-1 min-w-0 rounded-full ${(i + 0.5) / barras.length <= fracao ? cores.barraTocada : cores.barra}`}
                  style={{ height: `${Math.round(altura * 100)}%` }}
                />
              ))}
            </div>
            <div className={`flex items-center gap-1 text-[11px] tabular-nums leading-none ${cores.tempo}`}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="22" />
              </svg>
              <span>{fmtTempoAudio(tempoAtual)} / {fmtTempoAudio(duracao)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={mudarVelocidade}
            aria-label={`Velocidade ${rotuloVelocidade(velocidade)}. Toque para mudar`}
            className={`shrink-0 min-w-9 text-center text-[11px] font-semibold tabular-nums border rounded-full px-1.5 py-1 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${cores.chip} ${cores.foco}`}
          >
            {rotuloVelocidade(velocidade)}
          </button>
        </>
      )}
    </div>
  )
}
