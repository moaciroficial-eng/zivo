/* Pix da loja + fechamento da venda do agente vendedor — regras puras.
   A chave NUNCA é digitada pela Muse nem fica no código: o dono
   preenche em Configurações da Loja (loja_config.pix_*) e o servidor
   injeta chave + recebedor + valor exato do rascunho na mensagem.
   Comprovante sozinho NÃO confirma venda: só o registro explícito de
   que o dono conferiu o dinheiro na conta libera a confirmação. */

export type PixConfig = {
  pix_chave?: string | null
  pix_nome_recebedor?: string | null
  pix_tipo?: string | null
  pix_ativo?: boolean | null
}

export const PIX_TIPOS = ['cnpj', 'cpf', 'telefone', 'email', 'aleatoria'] as const

const PLACEHOLDER = /(sua[-_ ]?chave|chave[-_ ]?pix|exemplo|placeholder|xxxx|000\.?000|123\.?456)/i

export function validarPixConfig(cfg: PixConfig | null | undefined):
  | { ok: true; chave: string; recebedor: string; tipo: string }
  | { ok: false; erro: string } {
  if (!cfg) return { ok: false, erro: 'Pix da loja não configurado. Preencha em Configurações da Loja antes de fechar venda pelo Pix.' }
  if (cfg.pix_ativo !== true) return { ok: false, erro: 'Pix da loja está desligado em Configurações da Loja. Ligue e confira a chave antes de enviar.' }
  const chave = (cfg.pix_chave ?? '').trim()
  const recebedor = (cfg.pix_nome_recebedor ?? '').trim()
  const tipo = (cfg.pix_tipo ?? '').trim().toLowerCase()
  if (!chave || PLACEHOLDER.test(chave)) {
    return { ok: false, erro: 'Chave Pix não configurada (ou ainda é exemplo). O dono precisa preencher a chave real em Configurações da Loja.' }
  }
  if (!recebedor || PLACEHOLDER.test(recebedor)) {
    return { ok: false, erro: 'Nome do recebedor do Pix não configurado. Preencha exatamente como aparece no banco, em Configurações da Loja.' }
  }
  if (!(PIX_TIPOS as readonly string[]).includes(tipo)) {
    return { ok: false, erro: `Tipo da chave Pix inválido. Use: ${PIX_TIPOS.join(', ')}.` }
  }
  const digitos = chave.replace(/\D/g, '')
  if (tipo === 'cnpj' && digitos.length !== 14) return { ok: false, erro: 'Chave Pix do tipo CNPJ precisa ter 14 dígitos.' }
  if (tipo === 'cpf' && digitos.length !== 11) return { ok: false, erro: 'Chave Pix do tipo CPF precisa ter 11 dígitos.' }
  if (tipo === 'telefone' && (digitos.length < 10 || digitos.length > 13)) return { ok: false, erro: 'Chave Pix do tipo telefone parece inválida.' }
  if (tipo === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(chave)) return { ok: false, erro: 'Chave Pix do tipo e-mail parece inválida.' }
  return { ok: true, chave, recebedor, tipo }
}

export const fmtBRLPix = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const ROTULO_TIPO: Record<string, string> = {
  cnpj: 'CNPJ', cpf: 'CPF', telefone: 'telefone', email: 'e-mail', aleatoria: 'chave aleatória',
}

/* Texto curto que o servidor monta. A Muse pode mandar uma frase de
   abertura, mas chave/recebedor/valor vêm daqui — nunca do texto dela.
   Pede pra conferir o nome do recebedor antes de confirmar, sem
   explicar o porquê. */
export function textoPixConfigurado(cfg: { chave: string; recebedor: string; tipo: string }, total: number, abertura?: string | null): string {
  const linhas: string[] = []
  const intro = (abertura ?? '').trim()
  if (intro) linhas.push(intro)
  linhas.push(`Fechou! Total ${fmtBRLPix(total)} no Pix.`)
  linhas.push(`Chave Pix (${ROTULO_TIPO[cfg.tipo] ?? cfg.tipo}): ${cfg.chave}`)
  linhas.push(`Recebedor: ${cfg.recebedor}`)
  linhas.push('Confere o nome do recebedor antes de confirmar, tá? Depois me manda o comprovante aqui que eu separo a sua peça.')
  return linhas.join('\n')
}

/* A abertura da Muse não pode carregar chave/valor inventado: número
   longo, placeholder ou "R$" digitado por ela bloqueia o envio. */
export function aberturaPixSegura(texto: string | null | undefined): { ok: true } | { ok: false; erro: string } {
  const t = (texto ?? '').trim()
  if (!t) return { ok: true }
  if (PLACEHOLDER.test(t) || /\d[\d.\-/]{9,}\d/.test(t) || /r\$\s*\d/i.test(t)) {
    return { ok: false, erro: 'Texto de abertura do Pix não pode trazer chave nem valor digitados pela Muse — o servidor injeta chave, recebedor e valor exato do rascunho. Mande só uma frase curta, sem número.' }
  }
  return { ok: true }
}

export type EstadoPix =
  | 'aguardando_envio_pix'
  | 'aguardando_comprovante'
  | 'aguardando_dono_conferir_pix'
  | 'dono_confirmou_pagamento'

export function estadoPixDoPayload(payload: Record<string, unknown> | null | undefined, coluna?: unknown): EstadoPix | null {
  const v = (typeof coluna === 'string' && coluna) ? coluna
    : (payload?.pix_estado as string | undefined)
  return v === 'aguardando_envio_pix' || v === 'aguardando_comprovante'
    || v === 'aguardando_dono_conferir_pix' || v === 'dono_confirmou_pagamento' ? v : null
}

/* Trava central: venda Pix fechada pelo agente no WhatsApp só confirma
   depois do dono conferir na conta. Comprovante recebido não basta.
   Venda Pix fora desse fluxo (dono mandou lançar, origem antiga) segue
   como antes — quem decidiu foi ele. */
export function travaConfirmacaoPix(payload: Record<string, unknown> | null | undefined, colunaEstado?: unknown):
  { ok: true } | { ok: false; erro: string; estado: EstadoPix | null } {
  const p = payload ?? {}
  if (p.forma_pagamento !== 'pix') return { ok: true }
  const doAgenteWhatsapp = p.origem === 'whatsapp_muse' || !!p.contato_id
  if (!doAgenteWhatsapp) return { ok: true }
  const estado = estadoPixDoPayload(p, colunaEstado)
  if (estado === 'dono_confirmou_pagamento') return { ok: true }
  return {
    ok: false,
    estado,
    erro: 'Venda Pix do agente não confirma só pelo comprovante: falta o dono conferir se o dinheiro caiu na conta e registrar essa conferência (pix/dono-conferiu).',
  }
}

/* URL do comprovante na mensagem recebida (imagem ou documento já
   re-hospedados pelo inbound da Meta). */
export function comprovanteDaMensagem(m: { tipo?: string | null; conteudo?: string | null; raw?: unknown }):
  { url: string; tipo: 'imagem' | 'documento'; legenda: string | null } | null {
  const raw = (m.raw ?? {}) as Record<string, unknown>
  const img = (raw.image ?? {}) as Record<string, unknown>
  const doc = (raw.document ?? {}) as Record<string, unknown>
  const placeholders = ['📷 Imagem', '📄 Documento', 'Imagem', 'Documento']
  const legenda = m.conteudo && !placeholders.includes(m.conteudo.trim()) ? m.conteudo.trim() : null
  if ((m.tipo === 'imagem' || m.tipo === 'image') && typeof img.imageUrl === 'string' && img.imageUrl) {
    return { url: img.imageUrl, tipo: 'imagem', legenda }
  }
  if ((m.tipo === 'documento' || m.tipo === 'document') && typeof doc.url === 'string' && doc.url) {
    return { url: doc.url, tipo: 'documento', legenda: legenda ?? (typeof doc.fileName === 'string' ? doc.fileName : null) }
  }
  return null
}

export function perguntaConferirPix(nomeCliente: string | null, total: number, valorLido?: number | null): string {
  const quem = nomeCliente?.trim() ? nomeCliente.trim() : 'Cliente'
  const lido = valorLido != null && Number.isFinite(valorLido)
    ? ` No comprovante li ${fmtBRLPix(valorLido)}.` : ''
  return `${quem} mandou o comprovante do Pix de ${fmtBRLPix(total)}.${lido} Confere aí se caiu na conta? Só lanço a venda e baixo o estoque depois do seu sim.`
}
