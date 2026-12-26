import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { rodarProativo } from '@/lib/agentes/proativo'
import { autorizadoPorSegredo } from '@/lib/seguranca'

export async function POST(request: NextRequest) {
  /* Porta interna do agente: sem WEBHOOK_SECRET válido, não roda.
     Antes era pública — qualquer um disparava resumo da loja pra
     telefone arbitrário e gastava IA (achado S-05, Fase 1). */
  if (!autorizadoPorSegredo(request.headers.get('authorization'), process.env.WEBHOOK_SECRET)) {
    return NextResponse.json({ ok: false, error: 'não autorizado' }, { status: 401 })
  }
  const body = await request.json().catch(() => ({}))
  const userId    = body.userId    ?? process.env.WHATSAPP_USER_ID
  const ownerPhone = body.ownerPhone ?? process.env.OWNER_PHONE

  if (!userId || !ownerPhone) {
    return NextResponse.json({ ok: false, error: 'userId e ownerPhone obrigatórios' }, { status: 400 })
  }

  const cleanUserId = (userId as string).replace(/^﻿/, '').trim()

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  /* Verifica se já rodou hoje */
  const { data: config } = await admin
    .from('loja_config')
    .select('proativo_ultimo_run')
    .eq('user_id', cleanUserId)
    .maybeSingle()

  const forcar = body.forcar === true
  if (!forcar && config?.proativo_ultimo_run) {
    const ultimo = new Date(config.proativo_ultimo_run)
    const hoje   = new Date()
    if (
      ultimo.getFullYear() === hoje.getFullYear() &&
      ultimo.getMonth()    === hoje.getMonth()    &&
      ultimo.getDate()     === hoje.getDate()
    ) {
      return NextResponse.json({ ok: true, skipped: 'ja_rodou_hoje' })
    }
  }

  const resultado = await rodarProativo(admin, cleanUserId, (ownerPhone as string).replace(/\D/g, ''))

  return NextResponse.json({ ok: true, ...resultado })
}
