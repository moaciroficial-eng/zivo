import { createClient } from '@/lib/supabase/server'
import { createClient as createAdmin } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { montarNfcePayload, type FiscalCfg } from '@/lib/fiscal/nfce'
import { emitirNfce, consultarNfce, ambienteDaLoja } from '@/lib/fiscal/focus'
import { logErro } from '@/lib/log-erro'
import { getTenantContext } from '@/lib/tenant'
import { lerSegredos } from '@/lib/segredos'

export const maxDuration = 60

/* Emite a NFC-e de uma venda. ref idempotente (venda-<id>): reenviar não
   duplica. Salva o resultado em notas_fiscais. */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  let vendaId: string
  try { vendaId = (await request.json()).vendaId } catch { return new NextResponse('Invalid JSON', { status: 400 }) }
  if (!vendaId) return NextResponse.json({ ok: false, erro: 'vendaId obrigatório' }, { status: 400 })

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  const [{ data: venda }, { data: cfg }] = await Promise.all([
    admin.from('vendas').select('id, cliente_nome, forma_pagamento, produtos, valor, cpf_nota').eq('id', vendaId).eq('user_id', tenantId).maybeSingle(),
    admin.from('loja_config').select('fiscal_ativo, fiscal_ambiente, fiscal_cnpj, fiscal_razao_social, fiscal_ie, fiscal_regime, fiscal_csc_id, fiscal_cep, fiscal_logradouro, fiscal_numero, fiscal_bairro, fiscal_municipio, fiscal_uf, fiscal_cod_municipio').eq('user_id', tenantId).maybeSingle(),
  ])
  if (!venda) return NextResponse.json({ ok: false, erro: 'Venda não encontrada.' }, { status: 404 })
  /* CSC mora em loja_segredos (S-08) — injeta no cfg só no servidor. */
  if (cfg) (cfg as Record<string, unknown>).fiscal_csc = (await lerSegredos(admin, tenantId)).fiscal_csc
  if (!cfg?.fiscal_ativo) return NextResponse.json({ ok: false, erro: 'Emissão fiscal desligada (ligue em Configurações → Fiscal).' })

  /* Dados fiscais dos produtos (NCM/CFOP/categoria) */
  const prods = Array.isArray(venda.produtos) ? venda.produtos as { estoque_id?: string }[] : []
  const ids = [...new Set(prods.map(p => p.estoque_id).filter(Boolean))] as string[]
  const estoqueById = new Map<string, { id: string; ncm?: string | null; cfop?: string | null; categoria?: string | null }>()
  if (ids.length) {
    const { data: itens } = await admin.from('estoque').select('id, ncm, cfop, categoria').eq('user_id', tenantId).in('id', ids)
    for (const it of (itens ?? [])) estoqueById.set(it.id, it)
  }

  const amb = ambienteDaLoja(cfg.fiscal_ambiente)
  const ref = `venda-${vendaId}`
  const vendaComCpf = { ...venda, cliente_cpf: (venda as { cpf_nota?: string | null }).cpf_nota ?? null }
  const payload = montarNfcePayload(vendaComCpf, cfg as unknown as FiscalCfg, estoqueById)

  try {
    let r = await emitirNfce(ref, payload, amb)
    /* NFC-e processa async — se ainda não finalizou, consulta uma vez */
    let d = r.data as { status?: string; numero?: string; chave_nfe?: string; caminho_danfe?: string; caminho_xml_nota_fiscal?: string; mensagem_sefaz?: string; erros?: unknown }
    if (r.ok && (!d?.status || d.status === 'processando_autorizacao')) {
      await new Promise(res => setTimeout(res, 2500))
      const c = await consultarNfce(ref, amb)
      if (c.data) { r = c; d = c.data as typeof d }
    }

    const status = d?.status === 'autorizado' ? 'autorizado'
      : (d?.status && d.status !== 'processando_autorizacao') ? 'erro' : 'processando'
    const base = amb === 'producao' ? 'https://api.focusnfe.com.br' : 'https://homologacao.focusnfe.com.br'

    await admin.from('notas_fiscais').upsert({
      user_id: tenantId, venda_id: vendaId, ref, ambiente: amb,
      status,
      numero: d?.numero ?? null,
      chave: d?.chave_nfe ?? null,
      url_danfe: d?.caminho_danfe ? `${base}${d.caminho_danfe}` : null,
      url_xml: d?.caminho_xml_nota_fiscal ? `${base}${d.caminho_xml_nota_fiscal}` : null,
      mensagem: d?.mensagem_sefaz ?? (d?.erros ? JSON.stringify(d.erros).slice(0, 500) : null),
      raw: d ?? null,
      atualizado_em: new Date().toISOString(),
    }, { onConflict: 'user_id,ref' })

    if (!r.ok || status === 'erro') {
      return NextResponse.json({ ok: false, status, mensagem: d?.mensagem_sefaz ?? d?.erros ?? 'Falha na emissão', raw: d })
    }
    return NextResponse.json({ ok: true, status, numero: d?.numero, url_danfe: d?.caminho_danfe ? `${base}${d.caminho_danfe}` : null })
  } catch (err) {
    await logErro('fiscal/emitir', err, { vendaId }, tenantId)
    return NextResponse.json({ ok: false, erro: err instanceof Error ? err.message : 'falha' }, { status: 500 })
  }
}
