import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { capitalizarPrimeiroNome } from '@/lib/whatsapp'
import { statusAprovadoTemplates } from '@/lib/whatsapp-provision'
import type { PessoaPublico } from '@/lib/campanhas/disparo-template'
import { getTenantContext } from '@/lib/tenant'

/* Cria um disparo em massa: salva o cabeçalho + um registro 'pendente' por
   pessoa (congela nome/telefone/variáveis AGORA -- se o cliente mudar o
   cadastro depois, não afeta um disparo já criado). Fica 'enviando' na hora
   -- o dono acompanha e a própria tela chama o envio em lote até esvaziar.
   (Agendar com hora marcada foi deixado de fora: exigiria um cron rodando a
   cada poucos minutos, que o plano atual da Vercel não permite.) */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, erro: 'Não autorizado' }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { templateName, extras, bodyText, pessoas, filtro } = await request.json().catch(() => ({})) as {
    templateName?: string; extras?: string[]; bodyText?: string
    pessoas?: PessoaPublico[]; filtro?: unknown
  }
  if (!templateName) return NextResponse.json({ ok: false, erro: 'Faltou o template.' }, { status: 400 })
  if (!Array.isArray(pessoas) || pessoas.length === 0) return NextResponse.json({ ok: false, erro: 'Faltou o público.' }, { status: 400 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  /* A lista vem do navegador, então revalida no servidor: só gente da loja
     logada, sem opt-out, sem duplicado, com teto. O preview da tela não é
     garantia — um POST direto não pode disparar pra qualquer número. */
  if (pessoas.length > 2000) return NextResponse.json({ ok: false, erro: 'Público acima do teto de 2000 por disparo.' }, { status: 400 })
  const [{ data: contatosLoja }, { data: clientesLoja }] = await Promise.all([
    admin.from('whatsapp_contatos').select('id, phone, nao_receber').eq('user_id', tenantId),
    admin.from('clientes').select('id').eq('user_id', tenantId),
  ])
  const contatoPorId = new Map((contatosLoja ?? []).map(c => [c.id, c]))
  const telefonesOptOut = new Set((contatosLoja ?? []).filter(c => c.nao_receber).map(c => String(c.phone).replace(/\D/g, '').slice(-11)))
  const clientesIds = new Set((clientesLoja ?? []).map(c => c.id))
  const vistos = new Set<string>()
  const pessoasValidas = pessoas.filter(p => {
    const tel = String(p.phone ?? '').replace(/\D/g, '')
    if (tel.length < 10 || vistos.has(tel.slice(-11))) return false
    if (telefonesOptOut.has(tel.slice(-11))) return false
    if (p.contatoId && !contatoPorId.has(p.contatoId)) return false
    if (p.contatoId && contatoPorId.get(p.contatoId)?.nao_receber) return false
    if (p.clienteId && !clientesIds.has(p.clienteId)) return false
    if (!p.contatoId && !p.clienteId) return false
    vistos.add(tel.slice(-11))
    return true
  })
  if (pessoasValidas.length === 0) return NextResponse.json({ ok: false, erro: 'Nenhuma pessoa válida no público (opt-out ou fora da sua base).' }, { status: 400 })

  const wabaId = process.env.META_WABA_ID
  const token = process.env.META_ACCESS_TOKEN?.replace(/^﻿/, '').trim()
  if (wabaId && token) {
    const status = await statusAprovadoTemplates(wabaId, token).catch(() => new Map<string, string>())
    if (status.get(templateName) !== 'APPROVED') {
      return NextResponse.json({ ok: false, erro: 'Esse template ainda não está aprovado pela Meta.' }, { status: 400 })
    }
  }

  const { data: disparo, error } = await admin.from('disparo_templates').insert({
    user_id: tenantId,
    template_name: templateName,
    variaveis_extra: { extras: extras ?? [], bodyText: bodyText ?? null },
    filtro: filtro ?? null,
    total_destinatarios: pessoasValidas.length,
    status: 'enviando',
  }).select('id').single()

  if (error || !disparo) {
    return NextResponse.json({ ok: false, erro: error?.message ?? 'Falha ao criar o disparo.' }, { status: 500 })
  }

  const rows = pessoasValidas.map(p => ({
    disparo_id: disparo.id,
    user_id: tenantId,
    cliente_id: p.clienteId || null,
    contato_id: p.contatoId || null,
    phone: p.phone,
    nome: p.nome,
    variaveis: [capitalizarPrimeiroNome(p.nome, 'você'), ...(extras ?? [])],
    status: 'pendente',
  }))

  for (let i = 0; i < rows.length; i += 500) {
    const { error: errLote } = await admin.from('disparo_template_envios').insert(rows.slice(i, i + 500))
    if (errLote) return NextResponse.json({ ok: false, erro: `Falha ao gravar destinatários: ${errLote.message}` }, { status: 500 })
  }

  return NextResponse.json({ ok: true, disparoId: disparo.id, total: pessoasValidas.length, excluidos: pessoas.length - pessoasValidas.length })
}

/* Histórico dos disparos já criados (pra abrir o resultado de cada um). */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, erro: 'Não autorizado' }, { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data } = await admin.from('disparo_templates')
    .select('id, template_name, status, total_destinatarios, created_at')
    .eq('user_id', tenantId).order('created_at', { ascending: false }).limit(50)

  return NextResponse.json({ ok: true, disparos: data ?? [] })
}
