/* Player de áudio do WhatsApp -- funções puras (sem JSX), testáveis.
   O componente visual fica em app/whatsapp/PlayerAudio.tsx. */

/* Velocidades oferecidas no botão do player, na ordem do toque. */
export const VELOCIDADES_AUDIO = [1, 1.5, 2] as const

/* Próxima velocidade ao tocar no botão: 1x -> 1,5x -> 2x -> 1x.
   Valor desconhecido volta pra 1x. */
export function proximaVelocidade(atual: number): number {
  const i = (VELOCIDADES_AUDIO as readonly number[]).indexOf(atual)
  if (i < 0) return 1
  return VELOCIDADES_AUDIO[(i + 1) % VELOCIDADES_AUDIO.length]
}

/* Velocidade guardada no navegador: só aceita uma das oferecidas. */
export function velocidadeValida(valor: unknown): number {
  const n = typeof valor === 'string' ? Number(valor) : (valor as number)
  return (VELOCIDADES_AUDIO as readonly number[]).includes(n) ? n : 1
}

/* Rótulo do botão de velocidade: "1x", "1,5x", "2x" (vírgula, pt-BR). */
export function rotuloVelocidade(v: number): string {
  return `${String(v).replace('.', ',')}x`
}

/* Tempo do player: "0:07", "1:32", "1:02:03" acima de 1h.
   Sem tempo conhecido (null/NaN/Infinity) mostra "--:--" em vez de mentir. */
export function fmtTempoAudio(seg: number | null | undefined): string {
  if (seg == null || !isFinite(seg) || seg < 0) return '--:--'
  const total = Math.floor(seg)
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const ss = String(s).padStart(2, '0')
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`
  return `${m}:${ss}`
}

/* Fração 0..1 do clique/arrasto na barra de progresso. */
export function fracaoNaBarra(clientX: number, esquerda: number, largura: number): number {
  if (!isFinite(clientX) || !isFinite(esquerda) || !(largura > 0)) return 0
  const f = (clientX - esquerda) / largura
  if (f < 0) return 0
  if (f > 1) return 1
  return f
}

/* Alturas da onda visual (0,25..1), determinísticas a partir do seed (URL do
   áudio): o mesmo áudio desenha sempre a mesma onda, sem baixar nem decodificar
   o arquivo inteiro só pra desenhar barrinhas. É desenho, não a amplitude real
   da gravação -- a posição tocada é que é real (currentTime/duration). */
export function barrasOndaAudio(seed: string, quantidade = 28): number[] {
  let h = 2166136261
  const texto = seed || 'audio'
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  const barras: number[] = []
  let anterior = 0.55
  for (let i = 0; i < quantidade; i++) {
    /* LCG simples: mesma sequência pra mesmo seed, em qualquer aparelho. */
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0
    const bruto = (h % 1000) / 1000
    /* Suaviza com a barra anterior pra onda não virar dente de serra. */
    const altura = 0.25 + 0.75 * (anterior * 0.45 + bruto * 0.55)
    barras.push(Math.round(altura * 100) / 100)
    anterior = bruto
  }
  return barras
}
