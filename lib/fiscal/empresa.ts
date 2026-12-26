import { focusRequest, ambienteDaLoja } from '@/lib/fiscal/focus'
import { lerSegredos } from '@/lib/segredos'

/* ══════════════════════════════════════════════════════════════
   REGISTRAR EMPRESA NA FOCUS — cadastra a loja (CNPJ + certificado +
   CSC) na conta Focus do Terny, pra ela poder emitir NFC-e.

   Lê os dados fiscais da loja e baixa o certificado .pfx do bucket
   privado. Roda quando o dono sobe o certificado. Campos podem precisar
   de ajuste fino na 1ª emissão de homologação (a Focus devolve o erro).
   ══════════════════════════════════════════════════════════════ */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function registrarEmpresaFocus(admin: any, userId: string): Promise<{ ok: boolean; status: number; data: unknown }> {
  const { data: cfg } = await admin.from('loja_config')
    .select('nome_loja, fiscal_ambiente, fiscal_cnpj, fiscal_razao_social, fiscal_ie, fiscal_regime, fiscal_csc_id, fiscal_cep, fiscal_logradouro, fiscal_numero, fiscal_bairro, fiscal_municipio, fiscal_uf, fiscal_cod_municipio, fiscal_cert_path, owner_phone')
    .eq('user_id', userId).maybeSingle()

  if (!cfg?.fiscal_cnpj) return { ok: false, status: 0, data: { erro: 'Falta o CNPJ na configuração fiscal.' } }
  if (!cfg.fiscal_cert_path) return { ok: false, status: 0, data: { erro: 'Falta subir o certificado A1 (.pfx).' } }
  const segredos = await lerSegredos(admin, userId)
  if (!segredos.fiscal_cert_senha) return { ok: false, status: 0, data: { erro: 'Falta a senha do certificado.' } }

  /* Baixa o certificado do bucket privado e converte pra base64 */
  const { data: file, error: dlErr } = await admin.storage.from('certificados').download(cfg.fiscal_cert_path)
  if (dlErr || !file) return { ok: false, status: 0, data: { erro: 'Não consegui ler o certificado no armazenamento.' } }
  const base64 = Buffer.from(await file.arrayBuffer()).toString('base64')

  const amb = ambienteDaLoja(cfg.fiscal_ambiente)
  const cscFields = amb === 'producao'
    ? { csc_nfce_producao: segredos.fiscal_csc, id_token_nfce_producao: cfg.fiscal_csc_id }
    : { csc_nfce_homologacao: segredos.fiscal_csc, id_token_nfce_homologacao: cfg.fiscal_csc_id }

  /* Série dedicada ao Terny, pra não colidir com o sistema antigo da loja
     (que normalmente emite na série 1). Produção: série 2. Homologação:
     série 900 (faixa reservada a teste pela SEFAZ). A Focus controla a
     numeração por aqui, não pelo payload do cupom. */
  const serieFields = amb === 'producao'
    ? { serie_nfce_producao: '2', proximo_numero_nfce_producao: 1 }
    : { serie_nfce_homologacao: '900', proximo_numero_nfce_homologacao: 1 }

  const payload = {
    nome: cfg.fiscal_razao_social || cfg.nome_loja,
    nome_fantasia: cfg.nome_loja || cfg.fiscal_razao_social,
    cnpj: String(cfg.fiscal_cnpj).replace(/\D/g, ''),
    inscricao_estadual: cfg.fiscal_ie,
    regime_tributario: cfg.fiscal_regime === 'simples' ? '1' : cfg.fiscal_regime === 'presumido' ? '2' : '3',
    logradouro: cfg.fiscal_logradouro,
    numero: cfg.fiscal_numero,
    bairro: cfg.fiscal_bairro,
    municipio: cfg.fiscal_municipio,
    uf: cfg.fiscal_uf,
    cep: String(cfg.fiscal_cep ?? '').replace(/\D/g, ''),
    codigo_municipio: cfg.fiscal_cod_municipio,
    telefone: String(cfg.owner_phone ?? '').replace(/\D/g, '') || undefined,
    habilita_nfce: true,
    arquivo_certificado_base64: base64,
    senha_certificado: segredos.fiscal_cert_senha,
    ...cscFields,
    ...serieFields,
  }

  return focusRequest('POST', '/v2/empresas', payload, amb)
}
