import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { getLoja } from '@/lib/loja'
import { capitalizarPrimeiroNome, normalizarTelefoneBR } from '@/lib/whatsapp'
import { consultarStatusTemplates } from '@/lib/whatsapp-provision'
import { enviarTemplateDisparo } from '@/lib/campanhas/disparo-template'
import { getTenantContext } from '@/lib/tenant'

/* Envia UM template aprovado pra UM contato da conversa aberta.
   Antes template só saía pela tela de disparo em massa (público por
   segmento) -- o dono não conseguia nem testar mandando pro próprio
   número, nem reabrir uma conversa específica fora da janela de 24h.

   Travas: só dono logado, contato precisa ser da loja dele (user_id),
   template precisa estar APPROVED na Meta (conferido na hora, quando a
   consulta está configurada) e quem pediu pra não receber (nao_receber)
   não recebe. A variável {{1}} é o primeiro nome do contato, igual ao
   disparo; as demais vêm em `extras` na ordem. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, erro: 'Não autorizado' }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const body = await request.json().catch(() => ({})) as {
    contatoId?: string
    templateName?: string
    extras?: string[]
  }
  if (!body.contatoId || !body.templateName) {
    return NextResponse.json({ ok: false, erro: 'Faltou o contato ou o template.' }, { status: 400 })
  }

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  const { data: contato } = await admin.from('whatsapp_contatos')
    .select('id, phone, nome, cliente_id, nao_receber')
    .eq('id', body.contatoId).eq('user_id', tenantId).maybeSingle()
  if (!contato) return NextResponse.json({ ok: false, erro: 'Contato não encontrado nesta loja.' }, { status: 404 })
  if (contato.nao_receber) {
    return NextResponse.json({ ok: false, erro: 'Esse contato pediu pra não receber mensagens.' }, { status: 409 })
  }
  const phone = normalizarTelefoneBR(contato.phone ?? '')
  if (phone.length < 12 || phone.length > 13) {
    return NextResponse.json({ ok: false, erro: 'Telefone desse contato está inválido.' }, { status: 400 })
  }

  /* Confere na Meta que o template existe e está aprovado, e pega o texto
     do corpo + quantas variáveis ele tem -- assim a tela não precisa
     adivinhar e template em análise/reprovado não sai daqui. */
  let bodyText: string | undefined
  let qtdVariaveis: number | undefined
  const wabaId = process.env.META_WABA_ID
  const token = process.env.META_ACCESS_TOKEN?.replace(/^﻿/, '').trim()
  if (wabaId && token) {
    try {
      const templates = await consultarStatusTemplates(wabaId, token)
      const t = templates.find(x => x.name === body.templateName)
      if (!t) return NextResponse.json({ ok: false, erro: `Template "${body.templateName}" não existe na Meta.` }, { status: 404 })
      if (t.status !== 'APPROVED') {
        return NextResponse.json({ ok: false, erro: `Template "${body.templateName}" ainda não está aprovado na Meta (status: ${t.status}).` }, { status: 409 })
      }
      bodyText = t.bodyText
      qtdVariaveis = t.qtdVariaveis
    } catch (e) {
      return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : 'Falha ao conferir o template na Meta.' }, { status: 502 })
    }
  }

  const extras = (body.extras ?? []).map(v => String(v ?? ''))
  let variaveis: string[]
  if (qtdVariaveis === 0) {
    variaveis = []
  } else if (qtdVariaveis != null) {
    variaveis = [capitalizarPrimeiroNome(contato.nome, 'você'), ...extras].slice(0, qtdVariaveis)
    while (variaveis.length < qtdVariaveis) variaveis.push('')
    if (variaveis.some(v => !v.trim())) {
      return NextResponse.json({ ok: false, erro: 'Preencha todas as variáveis do template antes de enviar.' }, { status: 400 })
    }
  } else {
    variaveis = [capitalizarPrimeiroNome(contato.nome, 'você'), ...extras]
  }

  const loja = await getLoja(admin, tenantId).catch(() => null)
  const r = await enviarTemplateDisparo(admin, {
    userId: tenantId,
    phone,
    contatoId: contato.id,
    clienteId: contato.cliente_id ?? null,
    nome: contato.nome,
    templateName: body.templateName,
    variaveis,
    bodyText,
    creds: loja?.creds,
    origem: 'humano',
  })
  if (!r.ok) return NextResponse.json({ ok: false, erro: r.erro || 'Falha ao enviar o template.' }, { status: 502 })
  return NextResponse.json({ ok: true, messageId: r.messageId })
}
