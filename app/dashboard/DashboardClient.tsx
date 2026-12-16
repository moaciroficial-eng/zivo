'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import MetaModal from './MetaModal'
import SaudeFinanceiraModal, { type SaudeDados } from './SaudeFinanceiraModal'
import AiChat from '@/app/components/AiChat'
import SalesChart from '@/app/components/SalesChart'
import WhatsAppStatusCard from '@/app/components/WhatsAppStatusCard'
import type { OportunidadeFeed } from '@/lib/inteligencia/copy'

/* ── Types ────────────────────────────────────────────────────── */

type ProdutoPriorizar = {
  produto_id: string
  nome: string
  preco_venda: number
  estrategia: 'preco_cheio' | 'desconto'
  desconto_sugerido: number | null
  preco_com_desconto: number | null
  motivo: string
  vendido?: boolean
}

type ClienteContatar = {
  cliente_id: string
  nome: string
  telefone: string | null
  motivo: string
  mensagem_whatsapp?: string | null
}

type DiaPlano = {
  data: string
  dia_semana: string
  meta_dia: number
  produtos_priorizar: ProdutoPriorizar[]
  clientes_contatar: ClienteContatar[]
  dica: string
}

type Plano = {
  comentario_socio?: string
  resumo: {
    meta: number
    vendido: number
    restante: number
    percentual: number
    dias_restantes: number
    media_diaria_necessaria?: number
    vendas_necessarias?: number
  }
  dias: DiaPlano[]
}

type MetaRow = {
  id: string
  mes: string
  valor_meta: number
  plano: Plano | null
  plano_gerado_em: string | null
  plano_vendido_base: number | null
  plano_status?: 'aguardando_muse' | 'aguardando_aprovacao' | 'aprovado' | null
  plano_pedido_em?: string | null
  plano_aprovado_em?: string | null
  dividas_atuais: number | null
  despesas_fixas_mensais: number | null
  capital_de_giro: number | null
  situacao_financeira: 'risco' | 'estavel' | 'saudavel' | null
}

type Props = {
  user: { id: string; email: string }
  mes: string
  totalReceita: number
  totalVendas: number
  vendidoMes: number
  vendidoTernyMes: number
  lucroMes: number | null
  lucroParcial: boolean
  metaInicial: MetaRow | null
  vendasPorDia: { day: number; valor: number }[]
  setup?: SetupEstado
  modo?: 'dono' | 'funcionaria'
  paraResponder?: ItemResponder[]
  oportunidadesHoje?: OportunidadeFeed[]
}

export type ItemResponder = { id: string; pergunta: string; quando: string; contatoId: string | null; nome: string }

type SetupEstado = { loja: boolean; clientes: boolean; estoque: boolean; marcas: boolean; whatsapp: boolean; meta: boolean }

const HIDDEN_LABEL = '••••'

/* ── Constants ────────────────────────────────────────────────── */

const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
function fmtNum(n: number) { return fmt.format(n) }

/* ── Helpers ──────────────────────────────────────────────────── */

/* Estado do plano montado pela Muse. Plano antigo sem status é
   legado (vinha da IA paga) e conta como aprovado. Nada gera
   sozinho: o dono pede, a Muse monta, o dono aprova. */
function statusPlano(meta: MetaRow | null): 'aguardando_muse' | 'aguardando_aprovacao' | 'aprovado' | null {
  if (!meta) return null
  if (meta.plano_status) return meta.plano_status
  return meta.plano ? 'aprovado' : null
}

function getMesLabel(mes: string) {
  const MESES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']
  const [y, m] = mes.split('-')
  return `${MESES[Number(m) - 1]} ${y}`
}

type HealthStatus = 'saudavel' | 'atencao' | 'critico'

function calcHealthStatus(dividas: number, despesas: number, capital: number): HealthStatus {
  let score = 0
  // Capital vs despesas
  if      (capital >= despesas * 2) score += 2
  else if (capital >= despesas)     score += 1
  else                              score -= 1
  // Dívida vs capital
  if      (dividas === 0)              score += 2
  else if (dividas < capital * 0.3)    score += 1
  else if (dividas < capital)          score += 0
  else                                 score -= 2
  if (score >= 3) return 'saudavel'
  if (score >= 0) return 'atencao'
  return 'critico'
}

/* ── Icons ────────────────────────────────────────────────────── */

const IconTarget = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>
  </svg>
)
const IconStar = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
  </svg>
)
const IconTag = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2H2v10l9.29 9.29a1 1 0 0 0 1.41 0l9.59-9.59a1 1 0 0 0 0-1.41z"/><circle cx="7" cy="7" r="1" fill="currentColor"/>
  </svg>
)
const IconPhone = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.56 1.18h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.88a16 16 0 0 0 5.5 5.5l.88-.88a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 21 15.78z"/>
  </svg>
)
const IconLightbulb = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/>
    <path d="M9 18h6"/><path d="M10 22h4"/>
  </svg>
)
const IconEdit = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>
)
const IconRefresh = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M23 4v6h-6"/><path d="M1 20v-6h6"/>
    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
  </svg>
)
const IconShield = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
  </svg>
)
const IconAlertTriangle = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
    <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
  </svg>
)
const IconEye = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
  </svg>
)
const IconEyeOff = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
    <line x1="1" y1="1" x2="23" y2="23"/>
  </svg>
)

/* ── Sub-components ───────────────────────────────────────────── */

type ClienteCasado = { clienteId: string; nome: string; telefone: string | null; tamanho: string; motivo: string; copy: string }

function ProdutoCard({ p, envioLiberado = true }: { p: ProdutoPriorizar; envioLiberado?: boolean }) {
  const isDesconto = p.estrategia === 'desconto'
  const [aberto, setAberto] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [carregado, setCarregado] = useState(false)
  const [clientes, setClientes] = useState<ClienteCasado[]>([])
  const [nomeLimpo, setNomeLimpo] = useState('')
  /* adicionar cliente manualmente */
  const [busca, setBusca] = useState('')
  const [resultados, setResultados] = useState<{ id: string; nome: string; telefone: string | null }[]>([])
  const [manual, setManual] = useState<ClienteCasado | null>(null)

  async function toggle() {
    const novo = !aberto
    setAberto(novo)
    if (novo && !carregado) {
      setCarregando(true)
      try {
        const res = await fetch('/api/plano/produto-clientes', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ produtoId: p.produto_id, produtoNome: p.nome }),
        })
        const data = await res.json()
        setClientes(data.clientes ?? []); setNomeLimpo(data.nomeLimpo ?? '')
      } catch { /* ignora */ } finally { setCarregando(false); setCarregado(true) }
    }
  }

  useEffect(() => {
    if (!aberto || clientes.length > 0) return
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/clientes/buscar?termo=${encodeURIComponent(busca)}`)
        const data = await res.json(); setResultados(data.clientes ?? [])
      } catch { /* ignora */ }
    }, 250)
    return () => clearTimeout(t)
  }, [busca, aberto, clientes.length])

  function copyPara(nome: string, tam?: string) {
    const primeiro = nome.split(' ')[0]
    const alvo = nomeLimpo || p.nome
    return `Oi ${primeiro}! Chegou ${alvo} aqui na loja${tam ? ` no ${tam}` : ''} e achei que ia curtir. Passa pra ver ou me fala que te mando as fotos!`
  }

  return (
    <div className={`border rounded-xl transition ${p.vendido ? 'bg-emerald-900/20 border-emerald-700/40 opacity-70' : 'bg-zinc-800/60 border-zinc-700/60'}`}>
      <button onClick={toggle} disabled={p.vendido} className="w-full flex gap-3 p-3.5 text-left cursor-pointer disabled:cursor-default">
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${p.vendido ? 'bg-emerald-500/20 text-emerald-400' : isDesconto ? 'bg-amber-500/10 text-amber-400' : 'bg-emerald-500/10 text-emerald-400'}`}>
          {p.vendido ? <span className="text-base">✓</span> : isDesconto ? <IconTag /> : <IconStar />}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p className={`text-sm font-medium leading-snug ${p.vendido ? 'line-through text-zinc-500' : ''}`}>{p.nome}</p>
            {p.vendido && <span className="text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded shrink-0">Vendido ✓</span>}
          </div>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            {isDesconto && p.preco_com_desconto != null ? (
              <>
                <span className="text-xs text-zinc-500 line-through">{fmtNum(p.preco_venda)}</span>
                <span className="text-sm font-bold text-amber-400">{fmtNum(p.preco_com_desconto)}</span>
                <span className="text-xs font-semibold text-amber-400 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded">-{p.desconto_sugerido}%</span>
              </>
            ) : (
              <span className="text-sm font-bold text-emerald-400">{fmtNum(p.preco_venda)}</span>
            )}
            {!p.vendido && (
              <span className={`text-xs font-medium px-1.5 py-0.5 rounded border ${isDesconto ? 'text-amber-400 bg-amber-500/10 border-amber-500/20' : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'}`}>
                {isDesconto ? 'Desconto' : 'Preço cheio'}
              </span>
            )}
          </div>
          {!p.vendido && <p className="text-xs text-zinc-500 mt-1">{p.motivo}</p>}
        </div>
        {!p.vendido && <span className="text-zinc-600 text-xs mt-1 shrink-0">{aberto ? '▲' : '▼ oferecer'}</span>}
      </button>

      {aberto && !p.vendido && (
        <div className="px-3.5 pb-3.5 pl-[3.4rem] flex flex-col gap-2.5">
          {carregando && <p className="text-xs text-zinc-500 animate-pulse">buscando clientes certos...</p>}

          {!carregando && clientes.length > 0 && clientes.map(cl => (
            <div key={cl.clienteId} className="rounded-lg bg-zinc-900/50 border border-zinc-700/40 p-2.5">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-medium text-zinc-200">{cl.nome} <span className="text-zinc-500 font-normal">· {cl.motivo}</span></p>
                <button onClick={() => setClientes(prev => prev.filter(x => x.clienteId !== cl.clienteId))}
                  title="Não oferecer pra esse" className="text-zinc-500 hover:text-red-300 text-xs leading-none px-1 cursor-pointer shrink-0">✕</button>
              </div>
              <div className="mt-1.5">{envioLiberado
                ? <EnviarContato clienteId={cl.clienteId} nome={cl.nome} telefone={cl.telefone} mensagemInicial={cl.copy} />
                : <p className="text-[11px] text-amber-400">Aprove o plano pra liberar o envio.</p>}</div>
            </div>
          ))}

          {/* Nenhum casado OU adicionar outro cliente manualmente */}
          {!carregando && (
            <div className="rounded-lg bg-zinc-900/40 border border-dashed border-zinc-700/60 p-2.5">
              {manual ? (
                <div>
                  <p className="text-xs font-medium text-zinc-200 mb-1.5">{manual.nome}</p>
                  {envioLiberado
                    ? <EnviarContato clienteId={manual.clienteId} nome={manual.nome} telefone={manual.telefone} mensagemInicial={manual.copy} />
                    : <p className="text-[11px] text-amber-400">Aprove o plano pra liberar o envio.</p>}
                  <button onClick={() => setManual(null)} className="text-[11px] text-zinc-500 hover:text-zinc-300 mt-1.5 cursor-pointer">← escolher outro</button>
                </div>
              ) : (
                <>
                  <p className="text-[11px] text-zinc-500 mb-1.5">{clientes.length > 0 ? 'Oferecer pra outro cliente:' : 'Nenhum cliente casou. Escolher manualmente:'}</p>
                  <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar cliente por nome..."
                    className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500" />
                  {resultados.length > 0 && (
                    <div className="flex flex-col mt-1 max-h-32 overflow-y-auto">
                      {resultados.map(r => (
                        <button key={r.id} onClick={() => setManual({ clienteId: r.id, nome: r.nome, telefone: r.telefone, tamanho: '', motivo: '', copy: copyPara(r.nome) })}
                          className="text-left text-xs text-zinc-300 hover:bg-zinc-800 rounded px-2 py-1.5 cursor-pointer">{r.nome}</button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/* Caixa reutilizável: mensagem editável + foto + envio pelo Terny */
function EnviarContato({ clienteId, nome, telefone, mensagemInicial }: { clienteId: string | null; nome: string; telefone: string | null; mensagemInicial: string }) {
  const [msg, setMsg] = useState(mensagemInicial)
  const [fotoUrl, setFotoUrl] = useState<string | null>(null)
  const [subindo, setSubindo] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [enviado, setEnviado] = useState(false)
  const [via, setVia] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  async function subirFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (e.target) e.target.value = ''
    if (!file) return
    setSubindo(true); setErro(null)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('sem login')
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `campanhas/${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error } = await supabase.storage.from('biblioteca').upload(path, file, { contentType: file.type || 'image/jpeg' })
      if (error) { setErro('Não consegui subir a foto.'); return }
      setFotoUrl(supabase.storage.from('biblioteca').getPublicUrl(path).data.publicUrl)
    } catch { setErro('Falha ao subir a foto.') } finally { setSubindo(false) }
  }

  async function enviar() {
    if (!msg.trim() || enviando) return
    setEnviando(true); setErro(null)
    try {
      const res = await fetch('/api/plano/contatar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clienteId, nome, telefone, mensagem: msg, foto_url: fotoUrl }),
      })
      const data = await res.json()
      if (!data.ok) { setErro(data.erro ?? 'Falha ao enviar.'); return }
      setVia(data.via ?? null); setEnviado(true)
    } catch { setErro('Erro de conexão.') } finally { setEnviando(false) }
  }

  if (enviado) {
    return <p className="text-sm text-emerald-300 py-1">✓ Enviado pra {nome.split(' ')[0]}{via === 'template' ? ' (template — cliente frio)' : ''}</p>
  }

  return (
    <div>
      <textarea value={msg} onChange={e => setMsg(e.target.value)} rows={3}
        className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-2 text-xs text-zinc-200 resize-y focus:outline-none focus:border-emerald-500 [color-scheme:dark]" />
      {fotoUrl && (
        <div className="flex items-center gap-2 mt-1.5 text-[11px] text-zinc-400">
          <img src={fotoUrl} alt="" className="h-8 w-8 rounded object-cover" />
          📷 foto vai junto
          <button onClick={() => setFotoUrl(null)} className="text-zinc-500 hover:text-zinc-300 ml-auto cursor-pointer">remover</button>
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" onChange={subirFoto} className="hidden" />
      <div className="flex items-center gap-2 mt-2">
        <button onClick={enviar} disabled={enviando || !msg.trim()}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg px-3 py-1.5 transition cursor-pointer">
          {enviando ? 'Enviando...' : '📤 Enviar pelo Terny'}
        </button>
        <button onClick={() => fileRef.current?.click()} disabled={subindo || enviando}
          className="text-xs text-zinc-400 hover:text-zinc-200 border border-zinc-700 rounded-lg px-2.5 py-1.5 transition cursor-pointer">
          {subindo ? '⏳' : '📷 Foto'}
        </button>
      </div>
      {erro && <p className="text-[11px] text-red-300 mt-1.5">{erro}</p>}
    </div>
  )
}

/* Card de cliente do plano — fechado por padrão, expande no clique */
function ClienteCard({ c, envioLiberado = true }: { c: ClienteContatar; envioLiberado?: boolean }) {
  const [aberto, setAberto] = useState(false)
  return (
    <div className="bg-zinc-800/60 border border-zinc-700/60 rounded-xl p-3.5">
      <button onClick={() => setAberto(a => !a)} className="w-full flex gap-3 text-left cursor-pointer">
        <div className="w-8 h-8 rounded-lg bg-[#C79A54]/10 text-[#C79A54] flex items-center justify-center shrink-0 mt-0.5">
          <IconPhone />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium">{c.nome}</p>
          <p className="text-xs text-zinc-500 mt-0.5">{c.motivo}</p>
        </div>
        <span className="text-zinc-600 text-xs mt-1">{aberto ? '▲' : '▼ enviar'}</span>
      </button>
      {aberto && (
        <div className="mt-2.5 pl-11">
          {envioLiberado
            ? <EnviarContato clienteId={c.cliente_id} nome={c.nome} telefone={c.telefone} mensagemInicial={c.mensagem_whatsapp ?? ''} />
            : <div><p className="text-xs text-zinc-400 whitespace-pre-line">{c.mensagem_whatsapp}</p><p className="text-[11px] text-amber-400 mt-1.5">Aprove o plano pra liberar o envio.</p></div>}
        </div>
      )}
    </div>
  )
}

function CircularProgress({ pct, size = 148 }: { pct: number; size?: number }) {
  const cx = size / 2, cy = size / 2, r = size / 2 - 12
  const circ = 2 * Math.PI * r
  const offset = circ - Math.min(100, Math.max(0, pct)) / 100 * circ
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
      <defs>
        <linearGradient id="pg" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#C79A54" />
          <stop offset="100%" stopColor="#00D4AA" />
        </linearGradient>
      </defs>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#27272a" strokeWidth="11" />
      <circle cx={cx} cy={cy} r={r} fill="none"
        stroke={pct >= 100 ? '#10b981' : 'url(#pg)'}
        strokeWidth="11" strokeLinecap="round"
        strokeDasharray={circ} strokeDashoffset={offset}
        style={{ transition: 'stroke-dashoffset 1s ease-in-out' }}
      />
      <text x={cx} y={cy - 8} textAnchor="middle" dominantBaseline="middle"
        fill="white" fontSize={Math.round(size * 0.2)} fontWeight="bold"
        fontFamily="system-ui, sans-serif" style={{ transform: 'rotate(90deg)', transformOrigin: `${cx}px ${cy}px` }}>
        {Math.min(pct, 999)}%
      </text>
      <text x={cx} y={cy + size * 0.13} textAnchor="middle" dominantBaseline="middle"
        fill="#71717a" fontSize={Math.round(size * 0.09)}
        fontFamily="system-ui, sans-serif" style={{ transform: 'rotate(90deg)', transformOrigin: `${cx}px ${cy}px` }}>
        atingido
      </text>
    </svg>
  )
}

function SkeletonPlan() {
  return (
    <div className="animate-pulse space-y-3">
      {[1, 2, 3].map(i => (
        <div key={i} className="h-20 bg-zinc-800 rounded-xl" />
      ))}
    </div>
  )
}

/* ── Main component ───────────────────────────────────────────── */

/* Checklist de partida a frio — some quando tudo estiver feito */
function PrimeirosPassos({ setup }: { setup: SetupEstado }) {
  const [oculto, setOculto] = useState(false)
  const passos = [
    { ok: setup.loja,     titulo: 'Configurar a loja',      desc: 'Nome, endereço e horário',                    href: '/configuracoes/loja',   cta: 'Configurar' },
    { ok: setup.clientes, titulo: 'Importar seus clientes',  desc: 'Cola a lista — a IA organiza',                 href: '/clientes',             cta: 'Importar' },
    { ok: setup.estoque,  titulo: 'Subir seu estoque',       desc: 'Cola a lista ou importa a nota',               href: '/estoque',              cta: 'Importar' },
    { ok: setup.marcas,   titulo: 'Cadastrar suas marcas',   desc: 'Com markup pra calcular preço',                href: '/configuracoes/marcas', cta: 'Cadastrar' },
    { ok: setup.whatsapp, titulo: 'Conectar o WhatsApp',     desc: 'Pra IA atender e mandar campanhas',            href: '/whatsapp',             cta: 'Conectar' },
    { ok: setup.meta,     titulo: 'Definir a meta do mês',   desc: 'Destrava o plano de vendas diário',            href: null,                    cta: 'Definir abaixo ↓' },
  ]
  const feitos = passos.filter(p => p.ok).length
  if (feitos === passos.length || oculto) return null

  return (
    <div className="mb-6 rounded-2xl border border-[#C79A54]/30 bg-gradient-to-br from-[#C79A54]/10 to-[#A67C3D]/5 p-5">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <p className="text-base font-bold text-white">🚀 Primeiros passos</p>
          <p className="text-xs text-zinc-400 mt-0.5">Deixe o Terny pronto pra trabalhar por você — {feitos} de {passos.length} concluídos.</p>
        </div>
        <button onClick={() => setOculto(true)} className="text-zinc-500 hover:text-zinc-300 text-xs cursor-pointer shrink-0">ocultar</button>
      </div>
      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden mb-4">
        <div className="h-full bg-gradient-to-r from-[#C79A54] to-[#A67C3D] transition-all" style={{ width: `${(feitos / passos.length) * 100}%` }} />
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        {passos.map((p, i) => (
          <div key={i} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${p.ok ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-zinc-800 bg-zinc-900/40'}`}>
            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs shrink-0 ${p.ok ? 'bg-emerald-500/20 text-emerald-400' : 'bg-zinc-800 text-zinc-500'}`}>
              {p.ok ? '✓' : i + 1}
            </div>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-medium ${p.ok ? 'text-zinc-400 line-through' : 'text-zinc-100'}`}>{p.titulo}</p>
              {!p.ok && <p className="text-[11px] text-zinc-500">{p.desc}</p>}
            </div>
            {!p.ok && (p.href
              ? <Link href={p.href} className="text-[11px] font-semibold text-[#E0B36A] hover:text-[#F0CC88] border border-[#C79A54]/30 rounded-lg px-2.5 py-1 transition shrink-0">{p.cta}</Link>
              : <span className="text-[11px] text-zinc-500 shrink-0">{p.cta}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function tempoAtras(iso: string): string {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'agora'
  const m = Math.floor(s / 60); if (m < 60) return `${m}min`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

/* Fila "clientes para responder" — o que a IA escalou pro dono */
function ParaResponder({ itens }: { itens: ItemResponder[] }) {
  const [lista, setLista] = useState(itens)
  const [resolvendo, setResolvendo] = useState<string | null>(null)

  async function resolver(id: string) {
    setResolvendo(id)
    try {
      await fetch('/api/atendimento/resolver', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      setLista(l => l.filter(x => x.id !== id))
    } catch { /* ignora */ }
    setResolvendo(null)
  }

  if (lista.length === 0) return null

  return (
    <div className="mb-6 bg-amber-500/5 border border-amber-500/25 rounded-2xl p-5">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-lg">🙋</span>
        <h2 className="font-bold text-amber-200">Clientes para responder</h2>
        <span className="text-xs font-bold bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full">{lista.length}</span>
      </div>
      <p className="text-xs text-zinc-500 mb-3">A IA fez o primeiro contato e passou a bola pra você (fotos, pagamento, desconto).</p>
      <div className="flex flex-col gap-2">
        {lista.map(it => (
          <div key={it.id} className="flex items-center gap-3 bg-zinc-900/60 border border-zinc-800 rounded-xl px-4 py-3">
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-sm truncate">{it.nome}</p>
              <p className="text-xs text-zinc-400 truncate">{it.pergunta}</p>
            </div>
            <span className="text-[11px] text-zinc-600 shrink-0 hidden sm:block">{tempoAtras(it.quando)}</span>
            {it.contatoId && (
              <Link href={`/whatsapp?contato=${it.contatoId}`} className="shrink-0 text-xs font-semibold text-[#E0B36A] border border-[#C79A54]/40 bg-[#C79A54]/10 hover:bg-[#C79A54]/15 rounded-lg px-3 py-1.5 transition">
                Responder
              </Link>
            )}
            <button onClick={() => resolver(it.id)} disabled={resolvendo === it.id} title="Marcar como resolvido"
              className="shrink-0 text-zinc-500 hover:text-emerald-400 disabled:opacity-40 transition cursor-pointer p-1 text-sm font-bold">
              ✓
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

/* "Quem chamar hoje" — as melhores oportunidades do motor, direto no Painel
   (sem precisar abrir a aba escondida de IA). Edita e envia pelo Terny com
   o mesmo endpoint do feed de Oportunidades (/api/plano/contatar). */
function QuemChamarHoje({ itens }: { itens: OportunidadeFeed[] }) {
  const [lista, setLista] = useState(itens)
  const [abertoId, setAbertoId] = useState<string | null>(null)
  const [msgs, setMsgs] = useState<Record<string, string>>(() =>
    Object.fromEntries(itens.map(o => [o.clienteId, o.copy])))
  const [enviando, setEnviando] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  if (lista.length === 0) return null

  async function enviar(o: OportunidadeFeed) {
    const msg = msgs[o.clienteId] ?? o.copy
    if (!msg.trim() || enviando) return
    setEnviando(o.clienteId); setErro(null)
    try {
      const res = await fetch('/api/plano/contatar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clienteId: o.clienteId, nome: o.clienteNome, telefone: o.telefone, mensagem: msg,
          tipo: o.tipo, produtoNome: o.produtoNome, marca: o.marca, tamanho: o.tamanho, motivo: o.motivo,
        }),
      })
      const data = await res.json()
      if (!data.ok) { setErro(data.erro ?? 'Falha ao enviar.'); return }
      setLista(l => l.filter(x => x.clienteId !== o.clienteId))
    } catch { setErro('Erro de conexão.') } finally { setEnviando(null) }
  }

  return (
    <div className="mb-6 bg-zinc-900/80 border border-zinc-800/60 rounded-2xl p-5">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2">
          <span className="text-lg">💡</span>
          <h2 className="font-bold text-white">Quem chamar hoje</h2>
          <span className="text-xs font-bold bg-[#C79A54]/20 text-[#E0B36A] px-2 py-0.5 rounded-full">{lista.length}</span>
        </div>
        <Link href="/ia" className="text-xs text-zinc-500 hover:text-zinc-300 transition shrink-0">Ver todas →</Link>
      </div>
      <p className="text-xs text-zinc-500 mb-3">Produto certo × pessoa certa, calculado pelo Terny — envie em 1 clique.</p>
      <div className="flex flex-col gap-2">
        {lista.map(o => {
          const aberto = abertoId === o.clienteId
          return (
            <div key={o.clienteId} className="bg-zinc-950/60 border border-zinc-800 rounded-xl px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm truncate">
                    {o.clienteNome} <span className="text-zinc-500 font-normal">→ {o.produtoNome}{o.marca ? ` (${o.marca})` : ''} {o.tamanho}</span>
                  </p>
                  <p className="text-xs text-zinc-500 truncate">{o.motivo}</p>
                </div>
                <button
                  onClick={() => setAbertoId(aberto ? null : o.clienteId)}
                  className="shrink-0 text-xs font-semibold text-zinc-300 border border-zinc-700 hover:border-zinc-500 rounded-lg px-3 py-1.5 transition cursor-pointer"
                >
                  {aberto ? 'Fechar' : 'Ver mensagem'}
                </button>
              </div>
              {aberto && (
                <div className="mt-2.5">
                  <textarea
                    value={msgs[o.clienteId] ?? o.copy}
                    onChange={e => setMsgs(m => ({ ...m, [o.clienteId]: e.target.value }))}
                    rows={3}
                    className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-2 text-xs text-zinc-200 resize-y focus:outline-none focus:border-[#C79A54] [color-scheme:dark]"
                  />
                  <div className="flex items-center gap-2 mt-2">
                    <button
                      onClick={() => enviar(o)}
                      disabled={enviando === o.clienteId || !(msgs[o.clienteId] ?? o.copy).trim()}
                      className="text-xs font-semibold text-[#16151A] bg-[#C79A54] hover:bg-[#B98C46] disabled:opacity-50 rounded-lg px-3 py-1.5 transition cursor-pointer"
                    >
                      {enviando === o.clienteId ? 'Enviando...' : '📤 Enviar pelo Terny'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {erro && <p className="text-xs text-red-400 mt-2">{erro}</p>}
    </div>
  )
}

export default function DashboardClient({
  user, mes, totalReceita, totalVendas, vendidoMes, vendidoTernyMes, lucroMes, lucroParcial, metaInicial, vendasPorDia, setup, modo = 'dono', paraResponder = [], oportunidadesHoje = [],
}: Props) {
  const restrito = modo === 'funcionaria'   // modo funcionária: oculta todo valor financeiro
  const [meta,           setMeta]           = useState<MetaRow | null>(metaInicial)
  const [plano,          setPlano]          = useState<Plano | null>(metaInicial?.plano ?? null)
  const [isGenerating,   setIsGenerating]   = useState(false)
  const [generateError,  setGenerateError]  = useState<string | null>(null)
  const [showMetaModal,    setShowMetaModal]    = useState(false)
  const [showSaudeModal,   setShowSaudeModal]   = useState(false)
  const [showNextDays,     setShowNextDays]     = useState(false)
  const [valoresVisiveisRaw, setValoresVisiveisRaw] = useState(() => {
    if (typeof window === 'undefined') return false
    return localStorage.getItem('zivo:valoresVisiveis') === '1'
  })
  // No modo funcionária os valores do mês atual APARECEM (sem o toggle de ocultar);
  // o que fica escondido é o lucro (via prop null) e o painel de saúde financeira.
  const valoresVisiveis = restrito ? true : valoresVisiveisRaw

  const hoje = new Date().toISOString().split('T')[0]

  /* Pedir o plano NÃO chama IA paga: marca 'aguardando_muse' e a
     Muse monta na próxima passada, lendo a loja inteira pela
     portinha. O plano volta 'aguardando_aprovacao'. */
  const pedirPlano = useCallback(async () => {
    setIsGenerating(true)
    setGenerateError(null)
    try {
      const res = await fetch('/api/plano/pedir', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ mes, acao: 'pedir' }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? `Erro ${res.status}`)
      setMeta(prev => prev ? { ...prev, plano_status: 'aguardando_muse', plano_pedido_em: new Date().toISOString() } : prev)
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Não foi possível pedir o plano. Tente novamente.')
    } finally {
      setIsGenerating(false)
    }
  }, [mes])

  const aprovarPlano = useCallback(async () => {
    setIsGenerating(true)
    setGenerateError(null)
    try {
      const res = await fetch('/api/plano/pedir', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ mes, acao: 'aprovar' }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? `Erro ${res.status}`)
      setMeta(prev => prev ? { ...prev, plano_status: 'aprovado', plano_aprovado_em: new Date().toISOString() } : prev)
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Não foi possível aprovar o plano.')
    } finally {
      setIsGenerating(false)
    }
  }, [mes])

  async function handleSaveMeta(valor: number) {
    const res = await fetch('/api/salvar-meta', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ mes, valor_meta: valor }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.error ?? 'Erro ao salvar')
    }
    const { meta: newMeta } = await res.json() as { meta: MetaRow }
    setMeta(newMeta)
    setPlano(null)
    setShowMetaModal(false)
    await pedirPlano()
  }

  async function handleSaveSaude(dados: SaudeDados) {
    const supabase = createClient()
    const { data, error } = await supabase
      .from('metas')
      .update({
        dividas_atuais:         dados.dividas,
        despesas_fixas_mensais: dados.despesas_fixas,
        capital_de_giro:        dados.capital_de_giro,
        situacao_financeira:    dados.situacao_financeira,
      })
      .eq('user_id', user.id)
      .eq('mes', mes)
      .select()
    if (error) throw error
    if (data?.[0]) setMeta(data[0] as MetaRow)
    setShowSaudeModal(false)
    await pedirPlano()
  }

  /* ── Derived values ─────────────────────────────────────────── */

  const planoStatus  = statusPlano(meta)
  const envioLiberado = planoStatus === 'aprovado'
  const diasPlano    = plano?.dias ?? []
  const diaHoje      = diasPlano.find(d => d.data === hoje) ?? diasPlano[0] ?? null
  const proximosDias = diasPlano.filter(d => d.data > hoje).slice(0, 4)

  const pct         = meta ? Math.min(100, Math.round((vendidoMes / meta.valor_meta) * 100)) : 0
  const restanteMes = meta ? Math.max(0, meta.valor_meta - vendidoMes) : 0

  // Financial health calculations
  const temSaude      = !!(meta?.despesas_fixas_mensais || meta?.situacao_financeira)
  const despesas      = meta?.despesas_fixas_mensais ?? 0
  const dividas       = meta?.dividas_atuais ?? 0
  const capitalGiro   = meta?.capital_de_giro ?? 0
  const diasNoMes     = new Date(parseInt(mes.split('-')[0]), parseInt(mes.split('-')[1]), 0).getDate()

  const diaDoMes        = new Date().getDate()
  const diasRestantes   = Math.max(0, diasNoMes - diaDoMes)
  const diasPassados    = Math.max(1, diaDoMes)
  const mediaDiariaAtual = vendidoMes / diasPassados
  const mediaDiariaNec  = diasRestantes > 0 ? restanteMes / diasRestantes : 0
  const projecaoMensal  = mediaDiariaAtual * diasNoMes
  const statusPace      = pct >= 100 ? 'otimo'
    : mediaDiariaAtual >= mediaDiariaNec ? 'ok'
    : mediaDiariaAtual >= mediaDiariaNec * 0.75 ? 'atencao'
    : 'risco'
  const pontoEqMensal = despesas
  const pontoEqDiario = despesas > 0 ? despesas / diasNoMes : 0
  const margemLiquida = meta ? meta.valor_meta - despesas : 0
  const coberturaMeses = despesas > 0 ? capitalGiro / despesas : null
  const healthStatus: HealthStatus | null = !temSaude ? null
    : meta?.despesas_fixas_mensais
      ? calcHealthStatus(dividas, despesas, capitalGiro)
      : meta?.situacao_financeira === 'risco' ? 'critico'
      : meta?.situacao_financeira === 'saudavel' ? 'saudavel'
      : 'atencao'

  const healthConfig = {
    saudavel: { label: 'Saudável',  dot: 'bg-emerald-400', text: 'text-emerald-400', border: 'border-emerald-500/20', bg: 'bg-emerald-500/5'  },
    atencao:  { label: 'Atenção',   dot: 'bg-amber-400',   text: 'text-amber-400',   border: 'border-amber-500/20',   bg: 'bg-amber-500/5'    },
    critico:  { label: 'Crítico',   dot: 'bg-red-400',     text: 'text-red-400',     border: 'border-red-500/20',     bg: 'bg-red-500/5'      },
  }
  const hc = healthStatus ? healthConfig[healthStatus] : null

  return (
    <div className="min-h-screen bg-[#080B10] text-white">
      <div className="max-w-5xl mx-auto px-6 py-8">

        {/* O nome da loja alimenta a IA em TODAS as mensagens — sem ele, a
            copy sai genérica em todo lugar, não só nesta tela. Por isso tem
            um aviso próprio aqui, além de aparecer no checklist abaixo. */}
        {setup && !setup.loja && (
          <Link href="/configuracoes/loja" className="mb-4 flex items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 hover:bg-amber-500/15 transition">
            <span className="text-lg shrink-0">⚠️</span>
            <span className="flex-1">
              <b>Complete os dados da loja</b> — o nome ainda está em branco e a IA usa ele em toda mensagem que manda.
            </span>
            <span className="shrink-0 font-semibold">Completar →</span>
          </Link>
        )}

        {setup && <PrimeirosPassos setup={setup} />}

        <div className="mb-6 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <div className="flex items-center gap-2">
            {!restrito && (
              <button
                onClick={() => setValoresVisiveisRaw(v => {
                  const next = !v
                  localStorage.setItem('zivo:valoresVisiveis', next ? '1' : '0')
                  return next
                })}
                className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg px-2.5 py-1.5 transition cursor-pointer"
                title={valoresVisiveis ? 'Ocultar valores' : 'Mostrar valores'}
              >
                {valoresVisiveis ? <IconEyeOff /> : <IconEye />}
                {valoresVisiveis ? 'Ocultar' : 'Mostrar'}
              </button>
            )}
            {/* Atalho de 1 toque — sem isso, precisava entrar em Vendas pra
                só então achar o botão de Nova Venda. */}
            <Link
              href="/vendas?nova=1"
              className="flex items-center gap-1.5 text-xs font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] text-[#16151A] rounded-lg px-3 py-1.5 transition shadow-lg shadow-[#C79A54]/20"
            >
              + Nova Venda
            </Link>
          </div>
        </div>

        {paraResponder.length > 0 && <ParaResponder itens={paraResponder} />}

        {/* Summary cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
          <Link href="/vendas" className="bg-zinc-900/80 border border-zinc-800/60 hover:border-zinc-700 rounded-2xl p-5 transition group">
            <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider group-hover:text-zinc-400 transition">Receita do Mês</p>
            <p className="text-2xl font-bold mt-1 text-[#C79A54]">{valoresVisiveis ? fmtNum(vendidoMes) : HIDDEN_LABEL}</p>
          </Link>
          <Link href="/vendas" className="bg-zinc-900/80 border border-zinc-800/60 hover:border-zinc-700 rounded-2xl p-5 transition group">
            <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider group-hover:text-zinc-400 transition">Vendas do Mês</p>
            <p className="text-3xl font-bold mt-1">{valoresVisiveis ? totalVendas : HIDDEN_LABEL}</p>
          </Link>
          <WhatsAppStatusCard />
          <div className="bg-zinc-900/80 border border-zinc-800/60 rounded-2xl p-5 flex flex-col justify-between">
            <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Meta {getMesLabel(mes)}</p>
            {meta ? (
              <>
                <p className="text-2xl font-bold mt-1 text-[#C79A54]">{valoresVisiveis ? fmtNum(meta.valor_meta) : HIDDEN_LABEL}</p>
                <div className="mt-2">
                  <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-[#C79A54] to-[#00D4AA] rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-xs text-zinc-500 mt-1">{pct}% atingido</p>
                </div>
              </>
            ) : (
              <button onClick={() => setShowMetaModal(true)} className="mt-2 text-xs font-semibold text-[#C79A54] hover:text-[#E0B36A] transition text-left cursor-pointer">
                + Definir meta →
              </button>
            )}
          </div>
        </div>

        {vendidoTernyMes > 0 && (
          <Link href="/vendas" className="block bg-[#C79A54]/10 border border-[#C79A54]/30 rounded-2xl px-5 py-3 mb-3 flex items-center justify-between gap-3 hover:border-[#C79A54]/50 transition">
            <span className="text-sm text-[#E0B36A]">🤖 Vendido pelo Terny este mês</span>
            <span className="text-lg font-bold text-[#C79A54]">{valoresVisiveis ? fmtNum(vendidoTernyMes) : HIDDEN_LABEL}</span>
          </Link>
        )}

        {oportunidadesHoje.length > 0 && <QuemChamarHoje itens={oportunidadesHoje} />}

        {/* Lucro do mês */}
        {lucroMes !== null && (
          <div className={`rounded-2xl border px-5 py-4 mb-6 flex items-center justify-between gap-4 ${
            lucroMes >= 0 ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-red-500/5 border-red-500/20'
          }`}>
            <div>
              <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider flex items-center gap-2">
                Lucro bruto — {getMesLabel(mes)}
                {lucroParcial && <span className="text-amber-400 normal-case font-normal text-[10px]">parcial</span>}
              </p>
              <p className={`text-2xl font-bold mt-0.5 ${lucroMes >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {valoresVisiveis ? fmtNum(lucroMes) : HIDDEN_LABEL}
              </p>
              <p className="text-xs text-zinc-500 mt-0.5">
                {valoresVisiveis
                  ? <>receita {fmtNum(vendidoMes)} − custo {fmtNum(vendidoMes - lucroMes)}{lucroParcial && ' · alguns produtos sem custo cadastrado'}</>
                  : 'clique em mostrar para ver os valores'
                }
              </p>
            </div>
            <div className={`text-4xl font-bold shrink-0 ${lucroMes >= 0 ? 'text-emerald-500/20' : 'text-red-500/20'}`}>
              {lucroMes >= 0 ? '↑' : '↓'}
            </div>
          </div>
        )}

        <SalesChart data={vendasPorDia} mes={mes} />

        {/* ── Meta section ──────────────────────────────────────── */}
        {!meta ? (
          <div className="bg-zinc-900 border border-dashed border-zinc-700 rounded-2xl p-10 flex flex-col items-center gap-4 text-center">
            <div className="w-12 h-12 rounded-full bg-[#C79A54]/10 flex items-center justify-center text-[#C79A54]"><IconTarget /></div>
            <div>
              <p className="font-semibold text-lg">Defina sua meta de faturamento</p>
              <p className="text-zinc-400 text-sm mt-1 max-w-sm">A Muse monta um plano de vendas diário, lendo sua loja, o calendário e seus clientes, pra você bater a meta.</p>
            </div>
            <button onClick={() => setShowMetaModal(true)} className="mt-1 px-5 py-2.5 bg-gradient-to-r from-[#C79A54] to-[#00D4AA] hover:opacity-90 text-[#16151A] rounded-xl font-semibold text-sm transition cursor-pointer">
              Definir meta do mês
            </button>
          </div>
        ) : (
          <div className="space-y-5">

            {/* ── Meta Hero Dashboard ─────────────────────────── */}
            <div className="bg-zinc-900/80 border border-zinc-800/60 rounded-2xl overflow-hidden">

              {/* Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <div className="text-[#C79A54]"><IconTarget /></div>
                  <span className="font-semibold">Meta de {getMesLabel(mes)}</span>
                  <span className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${
                    statusPace === 'otimo' ? 'text-emerald-400 bg-emerald-500/15' :
                    statusPace === 'ok'    ? 'text-emerald-400 bg-emerald-500/10' :
                    statusPace === 'atencao' ? 'text-amber-400 bg-amber-500/10' :
                    'text-red-400 bg-red-500/10'
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                      statusPace === 'otimo' || statusPace === 'ok' ? 'bg-emerald-400' :
                      statusPace === 'atencao' ? 'bg-amber-400' : 'bg-red-400'
                    }`} />
                    {statusPace === 'otimo' ? 'Meta atingida!' : statusPace === 'ok' ? 'No prazo' : statusPace === 'atencao' ? 'Atenção' : 'Em risco'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {!isGenerating && (
                    <button onClick={pedirPlano} className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg px-2.5 py-1.5 transition cursor-pointer">
                      <IconRefresh /> Pedir plano pra Muse
                    </button>
                  )}
                  <button onClick={() => setShowMetaModal(true)} className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg px-2.5 py-1.5 transition cursor-pointer">
                    <IconEdit /> Editar
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex flex-col sm:flex-row items-center gap-6 px-5 py-6">

                {/* Anel circular */}
                <div className="shrink-0">
                  <CircularProgress pct={pct} size={148} />
                </div>

                {/* Métricas */}
                <div className="flex-1 w-full space-y-3">

                  {/* Vendido / Falta / Meta */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="bg-zinc-800/60 rounded-xl p-3">
                      <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">Vendido</p>
                      <p className="text-base font-bold text-emerald-400 mt-0.5 leading-none">{valoresVisiveis ? fmtNum(vendidoMes) : HIDDEN_LABEL}</p>
                    </div>
                    <div className="bg-zinc-800/60 rounded-xl p-3">
                      <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">Falta</p>
                      <p className="text-base font-bold mt-0.5 leading-none">{!valoresVisiveis ? HIDDEN_LABEL : pct >= 100 ? '—' : fmtNum(restanteMes)}</p>
                    </div>
                    <div className="bg-zinc-800/60 rounded-xl p-3">
                      <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">Meta</p>
                      <p className="text-base font-bold text-[#C79A54] mt-0.5 leading-none">{valoresVisiveis ? fmtNum(meta.valor_meta) : HIDDEN_LABEL}</p>
                    </div>
                  </div>

                  {/* Barra de progresso */}
                  <div>
                    <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
                      <div className="h-full rounded-full transition-all duration-700"
                        style={{ width: `${pct}%`, background: pct >= 100 ? '#00D4AA' : 'linear-gradient(90deg,#C79A54,#00D4AA)' }} />
                    </div>
                    <div className="flex justify-between text-[10px] text-zinc-600 mt-1">
                      <span>0</span>
                      <span>{fmtNum(meta.valor_meta)}</span>
                    </div>
                  </div>

                  {/* Ritmo / Precisa / Projeção / Dias */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="bg-zinc-800/40 rounded-lg px-3 py-2">
                      <p className="text-zinc-600 mb-0.5">Ritmo atual</p>
                      <p className="font-semibold text-zinc-200">{valoresVisiveis ? <>{fmtNum(mediaDiariaAtual)}<span className="text-zinc-500 font-normal">/dia</span></> : HIDDEN_LABEL}</p>
                    </div>
                    {diasRestantes > 0 && (
                      <div className="bg-zinc-800/40 rounded-lg px-3 py-2">
                        <p className="text-zinc-600 mb-0.5">Precisa</p>
                        <p className={`font-semibold ${mediaDiariaAtual >= mediaDiariaNec ? 'text-emerald-400' : 'text-amber-400'}`}>
                          {valoresVisiveis ? <>{fmtNum(mediaDiariaNec)}<span className="text-zinc-500 font-normal">/dia</span></> : HIDDEN_LABEL}
                        </p>
                      </div>
                    )}
                    <div className="bg-zinc-800/40 rounded-lg px-3 py-2">
                      <p className="text-zinc-600 mb-0.5">Projeção</p>
                      <p className={`font-semibold ${projecaoMensal >= meta.valor_meta ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {valoresVisiveis ? fmtNum(projecaoMensal) : HIDDEN_LABEL}
                      </p>
                    </div>
                    <div className="bg-zinc-800/40 rounded-lg px-3 py-2">
                      <p className="text-zinc-600 mb-0.5">Dias restantes</p>
                      <p className="font-semibold text-zinc-200">{diasRestantes}d</p>
                    </div>
                  </div>

                  {/* Insight dinâmico */}
                  {valoresVisiveis && statusPace === 'risco' && diasRestantes > 0 && (
                    <p className="text-xs text-red-400/80 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                      Ritmo atual projeta {fmtNum(projecaoMensal)} — {fmtNum(meta.valor_meta - projecaoMensal)} abaixo da meta. Intensifique as vendas.
                    </p>
                  )}
                  {valoresVisiveis && statusPace === 'atencao' && diasRestantes > 0 && (
                    <p className="text-xs text-amber-400/80 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
                      Precisa de {fmtNum(mediaDiariaNec - mediaDiariaAtual)}/dia a mais para bater a meta nos {diasRestantes} dias restantes.
                    </p>
                  )}
                  {(statusPace === 'ok' || statusPace === 'otimo') && (
                    <p className="text-xs text-emerald-400/80 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                      {pct >= 100 ? 'Parabéns! Meta atingida.' : valoresVisiveis ? `Projetando ${fmtNum(projecaoMensal)} — ${Math.round(projecaoMensal / meta.valor_meta * 100)}% da meta ao ritmo atual.` : 'No ritmo certo para bater a meta.'}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* ── Financial health panel (oculto no modo funcionária) ── */}
            {!restrito && (temSaude && hc ? (
              <div className={`bg-zinc-900 border rounded-2xl p-5 ${hc.border} ${hc.bg}`}>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <div className={hc.text}><IconShield /></div>
                    <span className="font-semibold">Saúde Financeira</span>
                    <span className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${hc.text} bg-zinc-800`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${hc.dot}`} />
                      {hc.label}
                    </span>
                  </div>
                  <button onClick={() => setShowSaudeModal(true)}
                    className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg px-2.5 py-1.5 transition cursor-pointer">
                    <IconEdit /> Editar
                  </button>
                </div>

                {/* Se só tem preset (sem dados detalhados), mostra descrição simplificada */}
                {!meta?.despesas_fixas_mensais && meta?.situacao_financeira && (
                  <div className="mb-4">
                    <p className="text-sm text-zinc-400">
                      {meta.situacao_financeira === 'risco'
                        ? 'Plano priorizando margem e evitando descontos. Foco em vendas de maior valor.'
                        : meta.situacao_financeira === 'estavel'
                        ? 'Plano equilibrado com descontos moderados quando necessário.'
                        : 'Plano pode usar descontos estratégicos para acelerar o giro.'}
                    </p>
                    <button onClick={() => setShowSaudeModal(true)} className="text-xs text-[#C79A54] hover:text-[#E0B36A] mt-2 transition cursor-pointer">
                      Adicionar dados detalhados para análise mais precisa →
                    </button>
                  </div>
                )}

                {meta?.despesas_fixas_mensais && <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
                  <div>
                    <p className="text-xs text-zinc-500 mb-0.5">Ponto de equilíbrio</p>
                    <p className="text-base font-bold">{valoresVisiveis ? <>{fmtNum(pontoEqMensal)}<span className="text-xs text-zinc-500">/mês</span></> : HIDDEN_LABEL}</p>
                    {valoresVisiveis && <p className="text-xs text-zinc-600">{fmtNum(pontoEqDiario)}/dia</p>}
                  </div>
                  <div>
                    <p className="text-xs text-zinc-500 mb-0.5">Margem após despesas</p>
                    <p className={`text-base font-bold ${margemLiquida >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {valoresVisiveis ? fmtNum(margemLiquida) : HIDDEN_LABEL}
                    </p>
                    {valoresVisiveis && margemLiquida < 0 && (
                      <p className="text-xs text-red-400">Meta insuficiente</p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-zinc-500 mb-0.5">Capital de giro</p>
                    <p className="text-base font-bold">{valoresVisiveis ? fmtNum(capitalGiro) : HIDDEN_LABEL}</p>
                    {valoresVisiveis && coberturaMeses !== null && (
                      <p className={`text-xs ${coberturaMeses >= 2 ? 'text-emerald-400' : coberturaMeses >= 1 ? 'text-amber-400' : 'text-red-400'}`}>
                        {coberturaMeses.toFixed(1)} meses de cobertura
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-zinc-500 mb-0.5">Dívidas</p>
                    <p className={`text-base font-bold ${dividas === 0 ? 'text-emerald-400' : dividas > capitalGiro ? 'text-red-400' : 'text-amber-400'}`}>
                      {valoresVisiveis ? fmtNum(dividas) : HIDDEN_LABEL}
                    </p>
                    {valoresVisiveis && dividas > 0 && capitalGiro > 0 && (
                      <p className="text-xs text-zinc-500">
                        {((dividas / capitalGiro) * 100).toFixed(0)}% do capital
                      </p>
                    )}
                  </div>
                </div>}

                {/* Alertas — só com dados detalhados */}
                {meta?.despesas_fixas_mensais && <div className="space-y-1.5">
                  {margemLiquida < 0 && (
                    <div className="flex items-start gap-2 text-xs text-red-400">
                      <IconAlertTriangle /><span>Meta abaixo das despesas fixas — aumente a meta ou reduza os custos.</span>
                    </div>
                  )}
                  {dividas > capitalGiro && (
                    <div className="flex items-start gap-2 text-xs text-red-400">
                      <IconAlertTriangle /><span>Dívida supera o capital de giro — plano prioriza margem, sem liquidações agressivas.</span>
                    </div>
                  )}
                  {healthStatus === 'atencao' && dividas > 0 && dividas <= capitalGiro && (
                    <div className="flex items-start gap-2 text-xs text-amber-400">
                      <IconAlertTriangle /><span>Há dívidas em aberto — plano evita descontos maiores que 12% para proteger a margem.</span>
                    </div>
                  )}
                  {coberturaMeses !== null && coberturaMeses < 1 && (
                    <div className="flex items-start gap-2 text-xs text-amber-400">
                      <IconAlertTriangle /><span>Capital de giro cobre menos de 1 mês de despesas — evite promoções que comprometam o caixa.</span>
                    </div>
                  )}
                  {healthStatus === 'saudavel' && (
                    <p className="text-xs text-emerald-400">Situação financeira saudável — plano pode usar descontos estratégicos quando necessário.</p>
                  )}
                </div>}
              </div>
            ) : (
              /* CTA para saúde financeira */
              <button
                onClick={() => setShowSaudeModal(true)}
                className="w-full flex items-center justify-between bg-zinc-900 border border-dashed border-zinc-700 hover:border-[#C79A54]/40 rounded-2xl px-5 py-4 transition group cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-zinc-800 flex items-center justify-center text-zinc-500 group-hover:text-[#C79A54] transition">
                    <IconShield />
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-medium text-zinc-300 group-hover:text-white transition">Como está sua empresa?</p>
                    <p className="text-xs text-zinc-500">Afogado, estável ou saudável — a IA calibra o plano de acordo</p>
                  </div>
                </div>
                <span className="text-zinc-500 group-hover:text-[#C79A54] transition text-sm">→</span>
              </button>
            ))}

            {/* ── Plan section ──────────────────────────────── */}
            {isGenerating ? (
              <div className="bg-zinc-900/80 border border-zinc-800/60 rounded-2xl p-6">
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-2 h-2 bg-[#C79A54] rounded-full animate-pulse" />
                  <span className="text-sm text-zinc-400">Pedindo plano pra Muse…</span>
                </div>
                <SkeletonPlan />
              </div>
            ) : generateError ? (
              <div className="bg-zinc-900 border border-red-900/40 rounded-2xl p-5 flex items-center justify-between gap-4">
                <p className="text-sm text-red-400">{generateError}</p>
                <button onClick={pedirPlano} className="text-sm text-zinc-300 hover:text-white border border-zinc-700 rounded-lg px-3 py-1.5 transition cursor-pointer shrink-0">
                  Tentar novamente
                </button>
              </div>
            ) : (
              <>
                {planoStatus === 'aguardando_muse' && (
                  <div className="bg-zinc-900/80 border border-[#C79A54]/30 rounded-2xl px-5 py-4 flex gap-3 items-start">
                    <span className="text-xl shrink-0 mt-0.5">🧠</span>
                    <div>
                      <p className="text-sm font-medium text-zinc-200">Plano pedido — aguardando a Muse</p>
                      <p className="text-xs text-zinc-500 mt-0.5">Ela monta na próxima passada, lendo meta, estoque, clientes e calendário. {plano ? 'Enquanto isso, vale o plano atual abaixo.' : 'Assim que montar, o plano aparece aqui pra você aprovar.'}</p>
                    </div>
                  </div>
                )}
                {planoStatus === 'aguardando_aprovacao' && plano && (
                  <div className="bg-zinc-900/80 border border-amber-500/30 rounded-2xl px-5 py-4 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-zinc-200">Plano novo da Muse — aguardando sua aprovação</p>
                      <p className="text-xs text-zinc-500 mt-0.5">Confira produtos, clientes e mensagens. O envio só libera depois do seu sim.</p>
                    </div>
                    <button onClick={aprovarPlano} disabled={isGenerating} className="shrink-0 text-sm font-semibold text-[#16151A] bg-[#C79A54] hover:bg-[#B98C46] disabled:opacity-50 rounded-lg px-4 py-2 transition cursor-pointer">
                      Aprovar plano
                    </button>
                  </div>
                )}
                {!plano && planoStatus !== 'aguardando_muse' && (
                  <div className="bg-zinc-900 border border-dashed border-zinc-700 rounded-2xl px-5 py-6 flex flex-col items-center gap-3 text-center">
                    <p className="text-sm text-zinc-400 max-w-sm">Sem plano ainda. Peça pra Muse montar o plano diário da meta — ela lê a loja inteira, o calendário e seus clientes.</p>
                    <button onClick={pedirPlano} disabled={isGenerating} className="px-5 py-2.5 bg-gradient-to-r from-[#C79A54] to-[#00D4AA] hover:opacity-90 disabled:opacity-50 text-[#16151A] rounded-xl font-semibold text-sm transition cursor-pointer">
                      Pedir plano pra Muse
                    </button>
                  </div>
                )}
                {plano && (
              <>
                {/* Comentário do sócio */}
                {plano.comentario_socio && (
                  <div className="bg-zinc-900/60 border border-zinc-700/50 rounded-2xl px-5 py-4 flex gap-3 items-start">
                    <span className="text-xl shrink-0 mt-0.5">🧑‍💼</span>
                    <p className="text-sm text-zinc-300 leading-relaxed">{plano.comentario_socio}</p>
                  </div>
                )}

                {/* Today's plan */}
                {diaHoje && (
                  <div className="bg-zinc-900/80 border border-zinc-800/60 rounded-2xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
                      <div>
                        <h2 className="font-semibold">Plano de Hoje</h2>
                        <p className="text-xs text-zinc-500 mt-0.5">{diaHoje.dia_semana}, {diaHoje.data.split('-').reverse().join('/')}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-zinc-500">Meta do dia</p>
                        <p className="text-lg font-bold text-[#C79A54]">{valoresVisiveis ? fmtNum(diaHoje.meta_dia) : HIDDEN_LABEL}</p>
                        {valoresVisiveis && pontoEqDiario > 0 && (
                          <p className={`text-xs mt-0.5 ${diaHoje.meta_dia >= pontoEqDiario ? 'text-emerald-400' : 'text-amber-400'}`}>
                            {diaHoje.meta_dia >= pontoEqDiario ? '✓ cobre despesas' : `⚠ eq: ${fmtNum(pontoEqDiario)}`}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="p-5 space-y-5">
                      {diaHoje.produtos_priorizar.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2.5">Produtos para priorizar</p>
                          <div className="space-y-2">
                            {diaHoje.produtos_priorizar.map((p, i) => <ProdutoCard key={i} p={p} envioLiberado={envioLiberado} />)}
                          </div>
                        </div>
                      )}

                      {diaHoje.clientes_contatar.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2.5">Clientes para contatar</p>
                          <div className="space-y-2">
                            {diaHoje.clientes_contatar.map((c, i) => <ClienteCard key={i} c={c} envioLiberado={envioLiberado} />)}
                          </div>
                        </div>
                      )}

                      {diaHoje.dica && (
                        <div className="flex items-start gap-2.5 bg-[#C79A54]/5 border border-[#C79A54]/15 rounded-xl p-3.5">
                          <div className="text-[#C79A54] mt-0.5 shrink-0"><IconLightbulb /></div>
                          <p className="text-sm text-zinc-300">{diaHoje.dica}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Próximos dias */}
                {proximosDias.length > 0 && (
                  <div className="bg-zinc-900/80 border border-zinc-800/60 rounded-2xl overflow-hidden">
                    <button
                      onClick={() => setShowNextDays(v => !v)}
                      className="w-full px-5 py-4 flex items-center justify-between cursor-pointer hover:bg-zinc-800/40 transition"
                    >
                      <h2 className="font-semibold">Próximos dias</h2>
                      <span className={`text-zinc-400 text-xs transition-transform duration-200 ${showNextDays ? 'rotate-180' : ''}`}>▼</span>
                    </button>
                    {showNextDays && (
                      <div className="divide-y divide-zinc-800 border-t border-zinc-800">
                        {proximosDias.map((dia, i) => (
                          <div key={i} className="px-5 py-4">
                            <div className="flex items-center justify-between mb-2">
                              <div>
                                <span className="font-medium text-sm">{dia.dia_semana}</span>
                                <span className="text-zinc-500 text-sm ml-2">{dia.data.split('-').reverse().join('/')}</span>
                              </div>
                              <div className="text-right">
                                <span className="text-sm font-bold text-[#C79A54]">{fmtNum(dia.meta_dia)}</span>
                                {pontoEqDiario > 0 && dia.meta_dia > 0 && (
                                  <span className={`ml-2 text-xs ${dia.meta_dia >= pontoEqDiario ? 'text-emerald-400' : 'text-amber-400'}`}>
                                    {dia.meta_dia >= pontoEqDiario ? '✓' : '⚠'}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="space-y-1">
                              {dia.produtos_priorizar.slice(0, 2).map((p, j) => (
                                <div key={j} className="flex items-center gap-2 text-xs text-zinc-400">
                                  <span className={p.estrategia === 'desconto' ? 'text-amber-400' : 'text-emerald-400'}>●</span>
                                  <span className="truncate">{p.nome}</span>
                                  <span className="shrink-0 font-medium">
                                    {p.estrategia === 'desconto' && p.preco_com_desconto != null ? fmtNum(p.preco_com_desconto) : fmtNum(p.preco_venda)}
                                  </span>
                                </div>
                              ))}
                              {dia.clientes_contatar.slice(0, 1).map((c, j) => (
                                <div key={j} className="flex items-center gap-2 text-xs text-zinc-500">
                                  <span className="text-[#C79A54]">●</span>
                                  <span className="truncate">{c.nome}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <AiChat />

      {showMetaModal && (
        <MetaModal
          mes={mes}
          currentMeta={meta?.valor_meta ?? null}
          onClose={() => setShowMetaModal(false)}
          onSave={handleSaveMeta}
        />
      )}

      {showSaudeModal && meta && (
        <SaudeFinanceiraModal
          current={temSaude ? {
            dividas:        dividas,
            despesas_fixas: despesas,
            capital_de_giro: capitalGiro,
          } : null}
          onClose={() => setShowSaudeModal(false)}
          onSave={handleSaveSaude}
        />
      )}
    </div>
  )
}
