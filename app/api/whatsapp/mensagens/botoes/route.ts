import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { sendWhatsAppButtons, sendWhatsAppList } from '@/lib/whatsapp'
import { getLoja } from '@/lib/loja'
import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

/* Envio MANUAL de botões/lista pelo dono (item 4) -- diferente da qualificação
   automática, aqui não marca raw.origem (é o dono decidindo, não a IA). */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  let phone: string, contatoId: string | undefined, corpo: string, tipo: 'botoes' | 'lista', opcoes: string[]
  try {
    const body = await request.json()
    phone = body.phone
    contatoId = body.contatoId
    corpo = body.corpo
    tipo = body.tipo
    opcoes = Array.isArray(body.opcoes)
      ? body.opcoes.filter((o: unknown) => typeof o === 'string' && o.trim()).map((o: string) => o.trim())
      : []
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 })
  }
  if (!phone || !corpo?.trim() || opcoes.length === 0) return new NextResponse('Dados inválidos.', { status: 400 })
  /* Validação no servidor (a Meta recusa com erro genérico; aqui a mensagem
     é clara em pt-BR): corpo até 1024, título de botão até 20 (lista até 24,
     limite da Meta pra linha), sem opção duplicada ignorando maiúsculas. */
  if (corpo.trim().length > 1024) return new NextResponse('O texto da mensagem aceita no máximo 1024 caracteres.', { status: 400 })
  const vistos = new Set<string>()
  for (const o of opcoes) {
    const chave = o.toLowerCase()
    if (vistos.has(chave)) return new NextResponse(`Opção duplicada: "${o}". Cada botão precisa de um título diferente.`, { status: 400 })
    vistos.add(chave)
  }
  if (tipo === 'botoes') {
    if (opcoes.length > 3) return new NextResponse('Botões aceitam no máximo 3 opções.', { status: 400 })
    const longa = opcoes.find(o => o.length > 20)
    if (longa) return new NextResponse(`O título "${longa}" passa de 20 caracteres — encurte o botão.`, { status: 400 })
  }
  if (tipo === 'lista') {
    if (opcoes.length > 10) return new NextResponse('Lista aceita no máximo 10 opções.', { status: 400 })
    const longa = opcoes.find(o => o.length > 24)
    if (longa) return new NextResponse(`O título "${longa}" passa de 24 caracteres — encurte a opção da lista.`, { status: 400 })
  }

  corpo = corpo.trim()

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  /* contatoId tem que ser da loja logada, e o telefone sai do contato —
     não dá pra registrar envio na conversa de outra loja. */
  if (contatoId) {
    const { data: contato } = await admin.from('whatsapp_contatos').select('id, phone')
      .eq('id', contatoId).eq('user_id', tenantId).maybeSingle()
    if (!contato) return new NextResponse('Contato não encontrado.', { status: 404 })
    phone = contato.phone
  }
  const loja = await getLoja(admin, tenantId).catch(() => null)

  let messageId: string | undefined
  try {
    if (tipo === 'botoes') {
      ({ messageId } = await sendWhatsAppButtons({
        phone, corpo, botoes: opcoes.map((titulo, i) => ({ id: `manual_${i}`, titulo })), creds: loja?.creds, userId: tenantId,
      }))
    } else {
      ({ messageId } = await sendWhatsAppList({
        phone, corpo, textoBotao: 'Escolher', linhas: opcoes.map((titulo, i) => ({ id: `manual_${i}`, titulo })), creds: loja?.creds, userId: tenantId,
      }))
    }
  } catch (err) {
    return new NextResponse(String(err), { status: 500 })
  }

  try {
    let cId = contatoId
    if (!cId) {
      const normalized = phone.replace(/\D/g, '')
      const number = normalized.startsWith('55') ? normalized : `55${normalized}`
      const { data: c } = await admin.from('whatsapp_contatos').select('id').eq('user_id', tenantId).eq('phone', number).maybeSingle()
      cId = c?.id
    }
    if (cId) {
      const timestamp = new Date().toISOString()
      await admin.from('whatsapp_mensagens').insert({
        user_id: tenantId, contato_id: cId, message_id: messageId ?? null,
        direcao: 'enviada', tipo: 'texto', conteudo: corpo, status: 'enviada', timestamp,
        raw: { interativo: { tipo, opcoes } },
      })
      await admin.from('whatsapp_contatos').update({ ultima_mensagem: corpo, ultima_mensagem_at: timestamp }).eq('id', cId)
    }
  } catch { /* histórico é secundário -- não derruba o envio */ }

  return NextResponse.json({ ok: true })
}
