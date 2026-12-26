import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import TemplatesClient from './TemplatesClient'
import { getTenantContext } from '@/lib/tenant'

export const metadata: Metadata = { title: 'WhatsApp · Templates — Terny' }

/* Cidade a partir do endereco livre da loja_config (placeholder da tela
   de configurações: "Rua Exemplo, 123 — Bairro, Cidade"). Só extrai no
   caso simples e legível: último trecho depois da vírgula, só letras/
   espaços/hífen, sem número. Qualquer dúvida devolve null e o rodapé
   sugerido fica só com o nome da loja -- nunca chutar cidade errada
   num template que vai pra Meta. */
function extrairCidade(endereco: string | null | undefined): string | null {
  if (!endereco) return null
  const limpo = endereco.trim().replace(/\s*\d{5}-?\d{3}\s*$/, '') // tira CEP no fim
  const trechos = limpo.split(',')
  if (trechos.length < 2) return null
  const cidade = trechos[trechos.length - 1].trim().replace(/\s*[-/]\s*[A-Za-z]{2}\s*$/, '').trim() // tira " - UF" / "/UF"
  if (cidade.length < 2 || cidade.length > 40) return null
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ]+(?:[ '-][A-Za-zÀ-ÖØ-öø-ÿ]+)*$/.test(cidade)) return null
  return cidade
}

/* Rodapé sugerido pro template novo: nome da loja logada (+ cidade,
   quando dá pra extrair com segurança). Sem nome_loja cadastrado,
   devolve '' -- campo vazio editável, nunca um nome de outra loja. */
function montarRodapeSugerido(nomeLoja: string | null | undefined, endereco: string | null | undefined): string {
  const nome = nomeLoja?.trim()
  if (!nome) return ''
  const cidade = extrairCidade(endereco)
  const rodape = cidade && cidade.toLowerCase() !== nome.toLowerCase() ? `${nome} · ${cidade}` : nome
  return rodape.slice(0, 60) // limite do rodapé de template da Meta
}

export default async function WhatsAppTemplatesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { data: config } = await supabase
    .from('loja_config')
    .select('nome_loja, endereco')
    .eq('user_id', tenantId)
    .maybeSingle()

  const rodapeSugerido = montarRodapeSugerido(config?.nome_loja, config?.endereco)

  return <TemplatesClient rodapeSugerido={rodapeSugerido} />
}
