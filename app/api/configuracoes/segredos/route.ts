import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'
import { adminClient } from '@/lib/supabase/admin'
import { salvarSegredos, type CampoSegredo } from '@/lib/segredos'

/* Grava segredo da loja (S-08): o navegador manda o valor novo uma
   vez, o servidor guarda em loja_segredos (só service_role) e nunca
   devolve. Só dono/administrador (permissão segredos.editar).
   modo_pin_hash NÃO passa por aqui (fluxo próprio com PIN atual). */

const CAMPOS_PERMITIDOS: CampoSegredo[] = ['meta_access_token', 'fiscal_csc', 'fiscal_cert_senha', 'mp_access_token']

export async function POST(request: NextRequest) {
  const ctx = await getTenantContext()
  if (!ctx) return NextResponse.json({ ok: false, erro: 'Não autorizado.' }, { status: 401 })
  if (!ctx.pode('segredos.editar')) {
    return NextResponse.json({ ok: false, erro: 'Só dono/administrador altera credenciais da loja.' }, { status: 403 })
  }
  let body: { campo?: string; valor?: string | null }
  try { body = await request.json() } catch { return NextResponse.json({ ok: false, erro: 'Dados inválidos.' }, { status: 400 }) }
  const campo = body.campo as CampoSegredo
  if (!CAMPOS_PERMITIDOS.includes(campo)) {
    return NextResponse.json({ ok: false, erro: 'Campo inválido.' }, { status: 400 })
  }
  const valor = typeof body.valor === 'string' ? body.valor.trim() : null
  /* Máscara/vazio = não mexi (preserva). Limpar de propósito só no
     token MP do clube (desligar pagamento online). */
  if (!valor || valor.startsWith('••••')) {
    if (campo === 'mp_access_token' && valor === '') {
      const r = await salvarSegredos(adminClient(), ctx.tenantId, { mp_access_token: null })
      return NextResponse.json(r.ok ? { ok: true } : { ok: false, erro: 'Não consegui salvar.' }, { status: r.ok ? 200 : 500 })
    }
    return NextResponse.json({ ok: true, preservado: true })
  }
  const r = await salvarSegredos(adminClient(), ctx.tenantId, { [campo]: valor })
  if (!r.ok) return NextResponse.json({ ok: false, erro: 'Não consegui salvar a credencial.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
