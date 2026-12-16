/* Helpers puros do acesso do agente (Muse) para lançar venda.
   Sem banco/rede: validação, resumo e regras testáveis isolados.
   A parte com banco fica em lib/agente-servidor.ts e a transação de
   verdade é a função confirmar_agente_venda no Supabase (migration
   20261212000001) — aqui nada grava venda. */

import { autorizadoPorSegredo } from './seguranca.ts'

export const FORMAS_PAGAMENTO_AGENTE = ['pix', 'dinheiro', 'debito', 'credito', 'crediario'] as const
export type FormaPagamentoAgente = (typeof FORMAS_PAGAMENTO_AGENTE)[number]

export type ItemRascunhoEntrada = {
  estoque_id?: string
  referencia?: string
  nome?: string
  tamanho?: string
  quantidade?: number
  preco_unitario?: number
  desconto_percentual?: number
}

export type RascunhoEntrada = {
  cliente_id?: string
  cliente_nome?: string
  cliente_telefone?: string
  itens: ItemRascunhoEntrada[]
  forma_pagamento: string
  parcelas?: number
  entrada?: number
  primeira_parcela?: string
  data_venda?: string
  agradecimento_whatsapp?: boolean
  nota_fiscal?: boolean
  cpf_nota?: string
  observacao?: string
  origem?: string
  contato_id?: string
  dono_aprovou_desconto?: boolean
  chave_idempotencia?: string
}

export type ItemRascunho = {
  estoque_id: string
  nome: string
  marca: string | null
  referencia: string | null
  tamanho: string
  quantidade: number
  preco_unitario: number
  desconto_percentual: number
  preco_cadastro: number | null
  estoque_disponivel: number
}

export type RascunhoNormalizado = {
  cliente_id: string | null
  cliente_nome: string
  itens: ItemRascunho[]
  forma_pagamento: FormaPagamentoAgente
  parcelas: number | null
  entrada: number
  primeira_parcela: string | null
  data_venda: string
  agradecimento_whatsapp: boolean
  nota_fiscal: boolean
  cpf_nota: string | null
  observacao: string | null
  origem: string
  contato_id: string | null
  dono_aprovou_desconto: boolean
  pix_estado?: string | null
  total: number
  avisos: string[]
}

/* Autenticação da portinha: chave própria do agente no header
   Authorization: Bearer <AGENTE_API_KEY>. Sem chave configurada no
   servidor, ninguém entra (fail-closed) — nunca cai em outra loja. */
export function agenteAutorizado(
  authorization: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return autorizadoPorSegredo(authorization, env.AGENTE_API_KEY)
}

/* Loja do agente, nesta precedência:
   1. AGENTE_USER_ID, quando definido (configuração explícita do agente);
   2. WHATSAPP_USER_ID, o identificador da loja original já configurado
      no ambiente — reaproveitado para o dono não precisar copiar o ID
      de uma variável sensível para outra.
   Não é chute nem busca por outra loja: só esses dois identificadores
   já configurados no servidor, sempre validados como UUID. Sem nenhum
   dos dois (ou com valor inválido), bloqueia (fail-closed). Se
   AGENTE_USER_ID estiver definido mas inválido, NÃO cai para o
   WHATSAPP_USER_ID: configuração explícita errada fecha a portinha. */
export function agenteUserId(env: Record<string, string | undefined> = process.env): string | null {
  const bruto = env.AGENTE_USER_ID ?? env.WHATSAPP_USER_ID ?? ''
  const v = bruto.replace(/^﻿/, '').trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null
}

export function agenteConfigurado(env: Record<string, string | undefined> = process.env): boolean {
  return !!(env.AGENTE_API_KEY ?? '').trim() && !!agenteUserId(env)
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function totalItens(itens: Pick<ItemRascunho, 'quantidade' | 'preco_unitario' | 'desconto_percentual'>[]): number {
  return round2(itens.reduce(
    (s, i) => s + i.quantidade * i.preco_unitario * (1 - i.desconto_percentual / 100), 0,
  ))
}

/* Parcelas do crediário: última absorve os centavos (100 em 3x =
   33,33 + 33,33 + 33,34), vencimento preso ao fim do mês
   (31/jan -> 28/fev, sem pular fevereiro). */
export function montarParcelas(total: number, entrada: number, numParcelas: number, primeira: string) {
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

export function validarEntradaRascunho(e: RascunhoEntrada): string[] {
  const erros: string[] = []
  if (!Array.isArray(e.itens) || e.itens.length === 0) erros.push('Informe pelo menos um item da venda.')
  if (Array.isArray(e.itens) && e.itens.length > 50) erros.push('Muitos itens num rascunho só (máximo 50).')
  for (const [i, item] of (e.itens ?? []).entries()) {
    if (!item.estoque_id && !item.referencia && !item.nome) {
      erros.push(`Item ${i + 1}: informe o produto (id, referência ou nome).`)
    }
    if (!item.tamanho?.trim()) erros.push(`Item ${i + 1}: informe o tamanho vendido.`)
    const qtd = item.quantidade ?? 1
    if (!Number.isInteger(qtd) || qtd < 1 || qtd > 999) erros.push(`Item ${i + 1}: quantidade inválida.`)
    if (item.preco_unitario != null && !(item.preco_unitario > 0)) erros.push(`Item ${i + 1}: preço inválido.`)
    const desc = item.desconto_percentual ?? 0
    if (desc < 0 || desc > 100) erros.push(`Item ${i + 1}: desconto fora de 0–100%.`)
  }
  if (!FORMAS_PAGAMENTO_AGENTE.includes(e.forma_pagamento as FormaPagamentoAgente)) {
    erros.push(`Forma de pagamento inválida. Use: ${FORMAS_PAGAMENTO_AGENTE.join(', ')}.`)
  }
  if (e.forma_pagamento === 'crediario') {
    if (!e.cliente_id && !e.cliente_nome?.trim()) erros.push('Crediário exige cliente identificado.')
    const p = e.parcelas ?? 0
    if (!Number.isInteger(p) || p < 1 || p > 24) erros.push('Crediário: informe parcelas entre 1 e 24.')
    if ((e.entrada ?? 0) < 0) erros.push('Crediário: entrada não pode ser negativa.')
    if (!e.primeira_parcela || !/^\d{4}-\d{2}-\d{2}$/.test(e.primeira_parcela)) {
      erros.push('Crediário: informe a data da primeira parcela (AAAA-MM-DD).')
    }
  }
  if (e.data_venda && !/^\d{4}-\d{2}-\d{2}$/.test(e.data_venda)) erros.push('Data da venda inválida (AAAA-MM-DD).')
  if (e.cpf_nota && e.cpf_nota.replace(/\D/g, '').length !== 11) erros.push('CPF da nota deve ter 11 dígitos.')
  return erros
}

const fmtBRL = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const ROTULO_PAGAMENTO: Record<FormaPagamentoAgente, string> = {
  pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito', crediario: 'Crediário da loja',
}

/* Resumo legível que o Moacir confirma antes de lançar. */
export function resumoRascunho(r: RascunhoNormalizado): string {
  const linhas = [`Venda para ${r.cliente_nome} — ${r.data_venda.split('-').reverse().join('/')}`]
  for (const i of r.itens) {
    const desc = i.desconto_percentual > 0 ? ` (-${i.desconto_percentual}%)` : ''
    linhas.push(`• ${i.quantidade}x ${i.nome}${i.marca ? ` (${i.marca})` : ''} tam. ${i.tamanho} — ${fmtBRL(i.preco_unitario)}${desc}`)
  }
  if (r.forma_pagamento === 'crediario' && r.parcelas && r.primeira_parcela) {
    const parcelas = montarParcelas(r.total, r.entrada, r.parcelas, r.primeira_parcela)
    linhas.push(`Total ${fmtBRL(r.total)} no crediário: entrada de ${fmtBRL(r.entrada)} + ${r.parcelas}x de ${fmtBRL(parcelas[0].valor)} (primeira em ${r.primeira_parcela.split('-').reverse().join('/')})`)
  } else {
    linhas.push(`Total ${fmtBRL(r.total)} no ${ROTULO_PAGAMENTO[r.forma_pagamento]}`)
  }
  linhas.push(`Agradecimento no WhatsApp: ${r.agradecimento_whatsapp ? 'ligado' : 'desligado'} · Nota fiscal: ${r.nota_fiscal ? 'ligada' : 'desligada'}`)
  if (r.avisos.length) linhas.push(`Avisos: ${r.avisos.join(' ')}`)
  return linhas.join('\n')
}

/* Avisos que não bloqueiam o rascunho, mas o Moacir precisa ver
   antes de confirmar. Estoque insuficiente bloqueia na confirmação. */
export function avisosItens(itens: ItemRascunho[]): string[] {
  const avisos: string[] = []
  for (const i of itens) {
    if (i.estoque_disponivel < i.quantidade) {
      avisos.push(`Estoque insuficiente: ${i.nome} tam. ${i.tamanho} tem ${i.estoque_disponivel} e a venda pede ${i.quantidade}.`)
    }
    if (i.preco_cadastro != null && Math.abs(i.preco_cadastro - i.preco_unitario) > 0.005) {
      avisos.push(`Preço diferente do cadastro: ${i.nome} está ${fmtBRL(i.preco_cadastro)} no estoque e ${fmtBRL(i.preco_unitario)} na venda.`)
    }
  }
  return avisos
}
