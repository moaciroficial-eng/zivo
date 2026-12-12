/* Avatar de contato do WhatsApp -- funções puras (sem JSX).
   A API oficial da Meta NÃO fornece foto de perfil de contato; o avatar é
   iniciais com cor consistente. A cor sai de um seed estável (phone/jid/id),
   nunca do nome, pra não mudar quando o contato é renomeado. */

/* Iniciais: 1ª letra do 1º nome + 1ª letra do último nome, maiúsculas.
   Ignora tokens que são telefone/símbolos (sem letra) -- ex.: nome salvo como
   "(62) 99999-9999" ou "+55 ..." não vira inicial. Sem nenhuma letra: '?'.
   Nome de uma palavra só: uma inicial. */
export function iniciaisContato(nome?: string | null): string {
  if (!nome) return '?'
  /* Faixa de letras explícita (com acentos) em vez de \p{L}: o target do
     projeto é ES2017, onde property escapes de regex não compilam. */
  const partes = nome
    .trim()
    .split(/\s+/)
    .map(p => p.replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ]+/, ''))
    .filter(p => /^[A-Za-zÀ-ÖØ-öø-ÿ]/.test(p))
  if (partes.length === 0) return '?'
  const primeira = partes[0][0].toUpperCase()
  if (partes.length === 1) return primeira
  const ultima = partes[partes.length - 1][0].toUpperCase()
  return `${primeira}${ultima}`
}

/* Índice de cor estável a partir do seed (phone/jid/id). Hash simples e
   determinístico -- mesmo seed, mesma cor, sempre. `total` é a quantidade de
   cores da paleta de quem chama (classes Tailwind fixas ficam no client). */
export function indiceCorAvatar(seed: string, total = 8): number {
  if (!seed || total <= 0) return 0
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return h % total
}
