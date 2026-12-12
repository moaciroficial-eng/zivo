/* Busca tolerante de produtos (biblioteca/catálogo do WhatsApp).
   O dono digita do jeito que fala — "camiseta GG Aramis", "aramis gg",
   "polo m", "calças jeans 42" — e precisa achar TODAS as peças que casam,
   em qualquer ordem, sem acento, singular/plural e sinônimo comum.
   Termo que é tamanho (GG, M, 42…) filtra pelo tamanho DISPONÍVEL;
   o resto casa em nome/marca/cor/categoria/gênero. */

export const norm = (s: string) =>
  (s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()

/* Tamanho gravado pode vir "GG", "G/G", "gg " — compara só letras/números. */
export const normTamanho = (s: string | number) => norm(String(s)).replace(/[^a-z0-9]/g, '')

const TAM_LETRAS = new Set(['pp', 'p', 'm', 'g', 'gg', 'xg', 'xgg', 'xs', 's', 'l', 'xl', 'xxl', 'xxxl'])
export function ehTamanho(t: string): boolean {
  const n = normTamanho(t)
  return TAM_LETRAS.has(n) || /^\d{2}$/.test(n)
}

/* Sinônimos que o lojista usa no balcão. Termo casa se QUALQUER forma
   do grupo aparecer no produto. */
const SINONIMOS: string[][] = [
  ['camiseta', 'camisetas', 'tshirt', 't-shirt', 'malha'],
  ['bermuda', 'bermudas', 'short', 'shorts'],
  ['calca', 'calcas'],
  ['tenis', 'sapatenis'],
  ['bone', 'bones', 'cap'],
  ['masculino', 'masc', 'homem'],
  ['feminino', 'fem', 'mulher'],
  ['infantil', 'kids', 'crianca'],
  ['chinelo', 'sandalia', 'slide'],
  ['moletom', 'blusa'],
  ['jaqueta', 'casaco'],
]

function alternativas(termo: string): string[] {
  const grupo = SINONIMOS.find(g => g.includes(termo))
  return grupo ?? [termo]
}

/* Token casa com termo: igual, prefixo (plural/derivado) ou termo contido
   num token maior (ex.: "aramis" em "aramis-jeans" já tokenizado). */
function tokenCasa(token: string, termo: string): boolean {
  if (!token || !termo) return false
  if (token === termo) return true
  if (termo.length >= 3 && token.startsWith(termo)) return true
  if (token.length >= 3 && termo.startsWith(token)) return true
  return false
}

export type ProdutoBuscavel = {
  nome?: string | null
  marca?: string | null
  cor?: string | null
  categoria?: string | null
  genero?: string | null
  tamanhosDisp: string[]
}

export function separarTermos(q: string): { texto: string[]; tamanhos: string[] } {
  const termos = norm(q ?? '').split(/[^a-z0-9]+/).filter(Boolean)
  return {
    texto: termos.filter(t => !ehTamanho(t)),
    tamanhos: termos.filter(ehTamanho).map(normTamanho),
  }
}

export function casaProduto(p: ProdutoBuscavel, q: string): boolean {
  const { texto, tamanhos } = separarTermos(q)
  const tokens = norm([p.nome, p.marca, p.cor, p.categoria, p.genero].filter(Boolean).join(' '))
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  const casaTexto = texto.every(t => alternativas(t).some(alt => tokens.some(tok => tokenCasa(tok, alt))))
  const disp = p.tamanhosDisp.map(normTamanho)
  const casaTamanho = tamanhos.every(t => disp.includes(t))
  return casaTexto && casaTamanho
}

/* Relevância simples: marca/nome exatos primeiro, pra lista grande
   começar pelo que o dono provavelmente quis. */
export function pontuacaoProduto(p: ProdutoBuscavel, q: string): number {
  const { texto } = separarTermos(q)
  const marca = norm(p.marca ?? '')
  const nome = norm(p.nome ?? '')
  let pontos = 0
  for (const t of texto) {
    if (marca === t) pontos += 4
    else if (marca.includes(t)) pontos += 2
    if (nome.split(/[^a-z0-9]+/).includes(t)) pontos += 2
    else if (nome.includes(t)) pontos += 1
  }
  return pontos
}
