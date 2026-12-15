/* Crediário — Fase 1: regras puras (sem banco/rede), testáveis.
   A gravação de verdade é transacional no Supabase (migration
   20261215000003): receber_crediario, estornar_pagamento_crediario e
   registrar_venda_crediario. Aqui ficam saldo, datas no fuso da loja,
   score interno de bom pagador e sugestão de limite. */

export const FUSO_LOJA = 'America/Sao_Paulo'

/* Hoje na loja (AAAA-MM-DD), não em UTC: às 22h no Brasil o UTC já
   virou amanhã e a venda/parcela nascia com data errada. */
export function hojeLoja(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: FUSO_LOJA, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(agora)
}

/* Data (AAAA-MM-DD) de um instante, no fuso da loja. */
export function dataLoja(instante: string | Date): string {
  return hojeLoja(typeof instante === 'string' ? new Date(instante) : instante)
}

export const round2 = (n: number) => Math.round(n * 100) / 100

export type ParcelaCrediario = {
  id: string
  crediario_id?: string
  numero: number
  valor: number
  /* Quanto já foi pago desta parcela (livro de pagamentos). Ausente em
     registros antigos / antes da migration da Fase 1. */
  valor_pago?: number | null
  data_vencimento: string
  pago: boolean
  data_pagamento: string | null
}

export type CrediarioResumo = {
  id: string
  cliente_id?: string | null
  valor_total: number
  valor_entrada: number
  num_parcelas: number
  status: string
  created_at?: string
  parcelas_crediario: ParcelaCrediario[]
}

/* Quanto falta numa parcela. O valor original nunca é apagado:
   parcial soma em valor_pago e o saldo é a diferença. Registro antigo
   sem valor_pago: paga = saldo 0; aberta = o valor que está lá (nos
   parciais antigos o valor já tinha sido reduzido na época). */
export function saldoParcela(p: ParcelaCrediario): number {
  if (p.valor_pago != null) return Math.max(0, round2(Number(p.valor) - Number(p.valor_pago)))
  return p.pago ? 0 : round2(Number(p.valor))
}

export function pagoParcela(p: ParcelaCrediario): number {
  if (p.valor_pago != null) return round2(Number(p.valor_pago))
  return p.pago ? round2(Number(p.valor)) : 0
}

export function saldoCrediario(c: CrediarioResumo): number {
  return round2(c.parcelas_crediario.reduce((s, p) => s + saldoParcela(p), 0))
}

/* "A receber" certo mesmo depois de pagamento parcial: soma o saldo
   das parcelas, não valor_total − entrada − parcelas pagas. */
export function totalAReceber(crediarios: CrediarioResumo[]): number {
  return round2(crediarios.reduce((s, c) => s + saldoCrediario(c), 0))
}

/* Parcelas do crediário: última absorve os centavos (100 em 3x =
   33,33 + 33,33 + 33,34), vencimento preso ao fim do mês
   (31/jan -> 28/fev, sem pular fevereiro). Mesma regra da portinha. */
export function montarParcelasCrediario(total: number, entrada: number, numParcelas: number, primeira: string) {
  const restante = round2(total - entrada)
  const base = Math.floor((restante / numParcelas) * 100) / 100
  const [y, m, d] = primeira.split('-').map(Number)
  return Array.from({ length: numParcelas }, (_, i) => {
    const valor = i === numParcelas - 1 ? round2(restante - base * (numParcelas - 1)) : base
    const ultimoDia = new Date(Date.UTC(y, m + i, 0)).getUTCDate()
    const dia = Math.min(d, ultimoDia)
    const dt = new Date(Date.UTC(y, m - 1 + i, dia))
    return { numero: i + 1, valor, data_vencimento: dt.toISOString().slice(0, 10) }
  })
}

function diasEntre(de: string, ate: string): number {
  const a = Date.parse(`${de.slice(0, 10)}T00:00:00Z`)
  const b = Date.parse(`${ate.slice(0, 10)}T00:00:00Z`)
  return Math.round((b - a) / 86400000)
}

export type ScorePagador = {
  /* null = ainda sem histórico de crediário pra julgar */
  score: number | null
  classificacao: 'sem_historico' | 'otimo' | 'bom' | 'regular' | 'ruim'
  rotulo: string
  /* números que sustentam o score, pra mostrar na ficha */
  parcelasPagas: number
  pagasEmDia: number
  pagasComAtraso: number
  maiorAtrasoDias: number
  crediariosQuitados: number
  totalJaPago: number
  saldoAberto: number
  valorAtrasado: number
  parcelasAtrasadas: number
  maiorAtrasoAtualDias: number
  maiorCrediarioQuitado: number
  motivos: string[]
}

/* Score interno de bom pagador (0–100), só com o comportamento real no
   crediário da loja: pontualidade das parcelas pagas, tamanho do
   atraso, crediários quitados e atraso aberto agora. Sem IA, sem
   custo, e com os motivos escritos pra o dono entender o número. */
export function scorePagador(crediarios: CrediarioResumo[], hoje: string = hojeLoja()): ScorePagador {
  let parcelasPagas = 0, pagasEmDia = 0, pagasComAtraso = 0, maiorAtrasoDias = 0
  let somaAtrasoDias = 0, totalJaPago = 0, saldoAberto = 0, valorAtrasado = 0
  let parcelasAtrasadas = 0, maiorAtrasoAtualDias = 0
  let crediariosQuitados = 0, maiorCrediarioQuitado = 0

  for (const c of crediarios) {
    totalJaPago += Number(c.valor_entrada) || 0
    const saldo = saldoCrediario(c)
    saldoAberto += saldo
    if (c.status === 'quitado' || (c.parcelas_crediario.length > 0 && saldo <= 0.005)) {
      crediariosQuitados++
      maiorCrediarioQuitado = Math.max(maiorCrediarioQuitado, Number(c.valor_total) || 0)
    }
    for (const p of c.parcelas_crediario) {
      totalJaPago += pagoParcela(p)
      const saldoP = saldoParcela(p)
      if (p.pago || saldoP <= 0.005) {
        parcelasPagas++
        const atraso = p.data_pagamento ? diasEntre(p.data_vencimento, p.data_pagamento) : 0
        if (atraso <= 0) pagasEmDia++
        else {
          pagasComAtraso++
          somaAtrasoDias += atraso
          maiorAtrasoDias = Math.max(maiorAtrasoDias, atraso)
        }
      } else if (p.data_vencimento < hoje) {
        parcelasAtrasadas++
        valorAtrasado += saldoP
        maiorAtrasoAtualDias = Math.max(maiorAtrasoAtualDias, diasEntre(p.data_vencimento, hoje))
      }
    }
  }

  const base: Omit<ScorePagador, 'score' | 'classificacao' | 'rotulo' | 'motivos'> = {
    parcelasPagas, pagasEmDia, pagasComAtraso, maiorAtrasoDias, crediariosQuitados,
    totalJaPago: round2(totalJaPago), saldoAberto: round2(saldoAberto),
    valorAtrasado: round2(valorAtrasado), parcelasAtrasadas, maiorAtrasoAtualDias,
    maiorCrediarioQuitado: round2(maiorCrediarioQuitado),
  }

  if (parcelasPagas === 0 && parcelasAtrasadas === 0) {
    return {
      ...base, score: null, classificacao: 'sem_historico', rotulo: 'Sem histórico',
      motivos: ['Ainda não pagou parcela de crediário aqui — comece com limite baixo.'],
    }
  }

  /* Começa em 100 e desconta pelo comportamento:
     - parcela paga com atraso: até −40 conforme a proporção e os dias
     - atraso aberto agora: −15 a −45 conforme dias e valor
     - crediário quitado inteiro devolve confiança: +5 cada (máx +10) */
  let score = 100
  const motivos: string[] = []
  if (parcelasPagas > 0) {
    const propAtraso = pagasComAtraso / parcelasPagas
    const atrasoMedio = pagasComAtraso > 0 ? somaAtrasoDias / pagasComAtraso : 0
    score -= Math.round(propAtraso * 25 + Math.min(15, atrasoMedio / 2))
    motivos.push(pagasComAtraso === 0
      ? `Pagou ${parcelasPagas} parcela(s), todas em dia.`
      : `Pagou ${parcelasPagas} parcela(s): ${pagasEmDia} em dia, ${pagasComAtraso} com atraso (maior: ${maiorAtrasoDias} dia(s)).`)
  }
  if (parcelasAtrasadas > 0) {
    score -= maiorAtrasoAtualDias > 60 ? 45 : maiorAtrasoAtualDias > 30 ? 35 : maiorAtrasoAtualDias > 7 ? 25 : 15
    motivos.push(`Está com ${parcelasAtrasadas} parcela(s) atrasada(s) agora, há até ${maiorAtrasoAtualDias} dia(s).`)
  }
  if (crediariosQuitados > 0) {
    score += Math.min(10, crediariosQuitados * 5)
    motivos.push(`Já quitou ${crediariosQuitados} crediário(s) inteiro(s).`)
  }
  score = Math.max(0, Math.min(100, score))

  const classificacao = score >= 85 ? 'otimo' : score >= 65 ? 'bom' : score >= 40 ? 'regular' : 'ruim'
  const rotulo = classificacao === 'otimo' ? 'Ótimo pagador'
    : classificacao === 'bom' ? 'Bom pagador'
    : classificacao === 'regular' ? 'Pagador regular' : 'Risco alto'
  return { ...base, score, classificacao, rotulo, motivos }
}

export type LimiteCrediario = {
  /* teto sugerido de saldo em aberto (não é trava: o dono decide) */
  limiteSugerido: number
  /* quanto ainda cabe liberar agora, já descontando o saldo aberto */
  disponivel: number
  origem: 'manual' | 'historico' | 'inicial'
  explicacao: string
}

const arredonda50 = (n: number) => Math.max(0, Math.round(n / 50) * 50)

/* Sugestão de limite conforme o comportamento de pagamento:
   - limite manual do dono (clientes.limite_crediario) manda, se houver;
   - com crediário quitado: parte do maior já quitado, ajustado pelo score;
   - sem histórico de crediário: limite inicial baixo, sobe com o uso bom.
   Atrasado agora não zera o limite, mas o disponível cai a zero na
   prática pela explicação — quem decide liberar é o dono. */
export function limiteCrediario(
  s: ScorePagador,
  limiteManual?: number | null,
): LimiteCrediario {
  if (limiteManual != null && Number(limiteManual) > 0) {
    const limite = round2(Number(limiteManual))
    return {
      limiteSugerido: limite,
      disponivel: Math.max(0, round2(limite - s.saldoAberto)),
      origem: 'manual',
      explicacao: 'Limite definido manualmente por você na ficha do cliente.',
    }
  }
  if (s.maiorCrediarioQuitado > 0 && s.score != null) {
    const fator = s.score >= 85 ? 1.5 : s.score >= 65 ? 1.2 : s.score >= 40 ? 0.8 : 0.4
    const limite = Math.max(100, arredonda50(s.maiorCrediarioQuitado * fator))
    return {
      limiteSugerido: limite,
      disponivel: Math.max(0, round2(limite - s.saldoAberto)),
      origem: 'historico',
      explicacao: `Baseado no maior crediário já quitado e no score ${s.score}.`,
    }
  }
  const limite = 300
  return {
    limiteSugerido: limite,
    disponivel: Math.max(0, round2(limite - s.saldoAberto)),
    origem: 'inicial',
    explicacao: 'Limite inicial pra quem ainda não tem histórico de crediário. Sobe conforme paga em dia.',
  }
}

export type AlertaCrediario = { nivel: 'perigo' | 'atencao'; texto: string }

/* Alertas na hora de vender no crediário. Não trava a venda — avisa. */
export function alertasNovoCrediario(
  s: ScorePagador,
  limite: LimiteCrediario,
  valorNovo: number,
): AlertaCrediario[] {
  const alertas: AlertaCrediario[] = []
  if (s.parcelasAtrasadas > 0) {
    alertas.push({
      nivel: 'perigo',
      texto: `Cliente está atrasado: ${s.parcelasAtrasadas} parcela(s) vencida(s) há até ${s.maiorAtrasoAtualDias} dia(s). Pense antes de liberar mais.`,
    })
  }
  if (valorNovo > limite.disponivel) {
    alertas.push({
      nivel: s.saldoAberto + valorNovo > limite.limiteSugerido * 1.5 ? 'perigo' : 'atencao',
      texto: `Esse crediário passa do limite sugerido: saldo ficaria acima do teto de ${limite.limiteSugerido.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`,
    })
  }
  if (s.score != null && s.score < 40) {
    alertas.push({ nivel: 'perigo', texto: `Score de pagador baixo (${s.score}/100).` })
  } else if (s.score == null) {
    alertas.push({ nivel: 'atencao', texto: 'Cliente sem histórico de crediário — primeira vez no fiado.' })
  }
  return alertas
}

export const FORMAS_RECEBIMENTO = [
  { value: 'pix', label: 'Pix' },
  { value: 'dinheiro', label: 'Dinheiro' },
  { value: 'debito', label: 'Débito' },
  { value: 'credito', label: 'Crédito' },
] as const

export function rotuloForma(forma: string | null | undefined): string {
  return FORMAS_RECEBIMENTO.find(f => f.value === forma)?.label
    ?? (forma === 'outros' ? 'Não registrada' : forma ?? '—')
}

/* ── Setor Crediário: urgência da dívida e recibo ─────────────── */

export type UrgenciaCrediario = 'atrasado' | 'hoje' | 'semana' | 'depois' | 'quitado'

export type ClassificacaoUrgencia = {
  urgencia: UrgenciaCrediario
  /* próxima parcela em aberto (a mais urgente), se houver */
  proximaParcela: ParcelaCrediario | null
  saldo: number
  valorAtrasado: number
  parcelasAtrasadas: number
  maiorAtrasoDias: number
}

function somarDias(data: string, dias: number): string {
  const d = new Date(`${data.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/* Em que gaveta a dívida cai na tela do setor: atrasado manda, depois
   vencendo hoje, esta semana (próximos 7 dias) e o resto. Quitado é
   saldo zero. A próxima parcela é a aberta de vencimento mais antigo. */
export function classificarUrgencia(
  c: CrediarioResumo,
  hoje: string = hojeLoja(),
): ClassificacaoUrgencia {
  const abertas = c.parcelas_crediario
    .filter(p => saldoParcela(p) > 0.005)
    .sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento) || a.numero - b.numero)
  const saldo = saldoCrediario(c)
  const atrasadas = abertas.filter(p => p.data_vencimento < hoje)
  const base = {
    proximaParcela: abertas[0] ?? null,
    saldo,
    valorAtrasado: round2(atrasadas.reduce((s, p) => s + saldoParcela(p), 0)),
    parcelasAtrasadas: atrasadas.length,
    maiorAtrasoDias: atrasadas.length
      ? Math.max(...atrasadas.map(p => diasEntre(p.data_vencimento, hoje)))
      : 0,
  }
  if (saldo <= 0.005 || abertas.length === 0) return { ...base, urgencia: 'quitado' }
  if (atrasadas.length > 0) return { ...base, urgencia: 'atrasado' }
  const proxima = abertas[0].data_vencimento
  if (proxima === hoje) return { ...base, urgencia: 'hoje' }
  if (proxima <= somarDias(hoje, 7)) return { ...base, urgencia: 'semana' }
  return { ...base, urgencia: 'depois' }
}

const brl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

const dataBR = (d: string) => {
  const [y, m, dia] = d.slice(0, 10).split('-')
  return `${dia}/${m}/${y}`
}

/* Recibo pronto pra mandar no WhatsApp depois de receber: valor, forma,
   data em que o cliente pagou de verdade e quanto ainda falta (ou que
   quitou). Curto e no tom da loja, sem cara de sistema. */
export function textoReciboCrediario(dados: {
  nomeLoja?: string | null
  clienteNome: string
  valorRecebido: number
  forma: string
  dataPagamento: string
  saldoRestante: number
  proximoVencimento?: string | null
}): string {
  const primeiroNome = dados.clienteNome.trim().split(/\s+/)[0] || dados.clienteNome
  const linhas = [
    `Recibo${dados.nomeLoja ? ` — ${dados.nomeLoja}` : ''} 🧾`,
    '',
    `Oi, ${primeiroNome}! Recebemos ${brl(dados.valorRecebido)} no ${rotuloForma(dados.forma).toLowerCase()}, pago em ${dataBR(dados.dataPagamento)}.`,
  ]
  if (dados.saldoRestante <= 0.005) {
    linhas.push('Seu crediário ficou quitado. Obrigado pela preferência! 🙏')
  } else {
    linhas.push(`Ainda faltam ${brl(dados.saldoRestante)} no seu crediário${dados.proximoVencimento ? `, próximo vencimento em ${dataBR(dados.proximoVencimento)}` : ''}.`)
    linhas.push('Obrigado! 🙏')
  }
  return linhas.join('\n')
}

/* Telefone do cadastro -> número do WhatsApp (só dígitos, com 55). */
export function telefoneWhatsApp(telefone: string | null | undefined): string | null {
  const digitos = (telefone ?? '').replace(/\D/g, '')
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')) return digitos
  return null
}
