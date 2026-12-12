/* Atribuição do funil de qualificação (funções puras, sem I/O).
   "Comprou" = o cliente fez uma venda entre o início da qualificação
   e JANELA_ATRIBUICAO_DIAS depois. Venda de outra época (antes da
   qualificação ou muito depois) não conta -- era isso que fazia a
   etapa passar de 100% quando a tela só olhava "já comprou alguma vez". */

export const JANELA_ATRIBUICAO_DIAS = 30

/* vendas.data_venda é só a data (YYYY-MM-DD, sem hora -- ver inserts em
   app/vendas/VendasClient.tsx), enquanto iniciado_at é timestamp.
   Comparar os dois como instante excluiria venda do mesmo dia feita
   depois da qualificação (meia-noite UTC da data é antes do início).
   Por isso a comparação é por DIA no fuso da loja: dia da venda menos
   dia do início, entre 0 e JANELA_ATRIBUICAO_DIAS (inclusive). */
const FUSO_LOJA = 'America/Sao_Paulo'
const DIA_MS = 24 * 60 * 60 * 1000

const formatoDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_LOJA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/* 'YYYY-MM-DD' -> número do dia (dias desde a epoch, UTC), ou null se
   não for uma data de calendário válida (ex.: 2026-02-30). */
function numeroDoDia(ano: number, mes: number, dia: number): number | null {
  const ms = Date.UTC(ano, mes - 1, dia)
  const d = new Date(ms)
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null
  return ms / DIA_MS
}

/* Data ISO (só data ou timestamp) -> número do dia no fuso da loja. */
function diaDaDataISO(valor: string): number | null {
  const texto = valor.trim()
  const soData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto)
  if (soData) return numeroDoDia(Number(soData[1]), Number(soData[2]), Number(soData[3]))

  const ms = Date.parse(texto)
  if (Number.isNaN(ms)) return null
  const partes = formatoDia.formatToParts(new Date(ms))
  const parte = (tipo: string) => Number(partes.find(p => p.type === tipo)?.value)
  return numeroDoDia(parte('year'), parte('month'), parte('day'))
}

export function comprouNaJanela(
  iniciadoAt: string,
  datasVenda: readonly string[] | null | undefined,
): boolean {
  if (!datasVenda || datasVenda.length === 0) return false
  const diaInicio = diaDaDataISO(iniciadoAt)
  if (diaInicio == null) return false

  return datasVenda.some(dataVenda => {
    if (typeof dataVenda !== 'string' || !dataVenda.trim()) return false
    const diaVenda = diaDaDataISO(dataVenda)
    if (diaVenda == null) return false
    const diferencaDias = diaVenda - diaInicio
    return diferencaDias >= 0 && diferencaDias <= JANELA_ATRIBUICAO_DIAS
  })
}
