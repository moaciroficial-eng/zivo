'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '@/app/components/useConfirm'

/* Biblioteca de ofertas salvas: toda oferta enviada fica aqui, sem precisar
   entrar na conversa de ninguém. "Enviar pra outro cliente" / "Editar" abrem
   o quadro de copiar oferta que já existe (recheck de estoque, preço/tamanho,
   escolher contatos, template fora da janela de 24h). */

export type OfertaBiblioteca = {
  id: string
  nome: string
  nomeEditado: boolean
  clienteNome: string | null
  contatoId: string | null
  status: string
  arquivada: boolean
  createdAt: string
  pecas: {
    estoque_id: string; nome: string; marca: string | null; foto_url: string
    tamanhos: string[]; preco_de: number | null; preco_por: number | null
  }[]
  tamanhos: string[]
  precos: { totalDe: number; totalPor: number; desconto: number; comPreco: number }
}

function fmtPreco(n: number): string {
  return `R$${n.toFixed(2).replace('.', ',')}`
}

function fmtData(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo',
  }).format(d)
}

export default function BibliotecaOfertas({ onFechar, onAbrirOferta }: {
  onFechar: () => void
  /* Abre o quadro (recheck + editar + escolher quem recebe). */
  onAbrirOferta: (ofertaId: string) => void
}) {
  const [ofertas, setOfertas] = useState<OfertaBiblioteca[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [erroAcao, setErroAcao] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [verArquivadas, setVerArquivadas] = useState(false)
  const [semMigration, setSemMigration] = useState(false)
  const [ocupadoId, setOcupadoId] = useState<string | null>(null)
  const [renomeandoId, setRenomeandoId] = useState<string | null>(null)
  const [nomeInput, setNomeInput] = useState('')
  const [confirmUI, pedirConfirm] = useConfirm()
  const buscaRef = useRef(busca)
  buscaRef.current = busca

  const carregar = useCallback(async (termo: string, arquivadas: boolean) => {
    setLoading(true)
    setErro(null)
    try {
      const params = new URLSearchParams()
      if (termo.trim()) params.set('q', termo.trim())
      if (arquivadas) params.set('arquivadas', '1')
      const res = await fetch(`/api/whatsapp/ofertas/biblioteca?${params}`)
      const d = await res.json().catch(() => null)
      if (!d?.ok) throw new Error(d?.erro || 'Falha ao carregar as ofertas salvas.')
      setOfertas(d.ofertas ?? [])
      setSemMigration(!!d.semMigration)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar as ofertas salvas.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { carregar('', false) }, [carregar])

  /* Busca com respiro pra não disparar a cada tecla. */
  useEffect(() => {
    const t = setTimeout(() => carregar(busca, verArquivadas), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busca])

  function alternarArquivadas() {
    const novo = !verArquivadas
    setVerArquivadas(novo)
    carregar(buscaRef.current, novo)
  }

  async function acao(id: string, fn: () => Promise<Response>, depois?: () => void) {
    setOcupadoId(id)
    setErroAcao(null)
    try {
      const res = await fn()
      const d = await res.json().catch(() => null)
      if (!d?.ok) throw new Error(d?.erro || 'Não consegui fazer isso agora.')
      depois?.()
      await carregar(buscaRef.current, verArquivadas)
    } catch (e) {
      setErroAcao(e instanceof Error ? e.message : 'Não consegui fazer isso agora.')
    } finally {
      setOcupadoId(null)
    }
  }

  const patch = (id: string, body: Record<string, unknown>) => () =>
    fetch(`/api/whatsapp/ofertas/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  function salvarNome(o: OfertaBiblioteca) {
    acao(o.id, patch(o.id, { nome: nomeInput.trim() }), () => setRenomeandoId(null))
  }

  function excluir(o: OfertaBiblioteca) {
    pedirConfirm(
      `Excluir a oferta "${o.nome}" da biblioteca? As fotos já enviadas na conversa continuam lá.`,
      () => acao(o.id, () => fetch(`/api/whatsapp/ofertas/${o.id}`, { method: 'DELETE' })),
      { titulo: 'Excluir oferta salva', confirmar: 'Excluir', perigo: true },
    )
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onFechar}>
      {confirmUI}
      <div
        className="bg-zinc-900 border border-zinc-800 sm:rounded-2xl rounded-t-2xl w-full max-w-2xl h-[88vh] sm:h-[80vh] flex flex-col shadow-2xl"
        onClick={e => e.stopPropagation()}
        role="dialog" aria-label="Ofertas salvas"
      >
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-bold">📦 Ofertas salvas</h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Toda oferta enviada fica guardada aqui. Reuse sem entrar na conversa de ninguém — o estoque é rechecado ao enviar.
            </p>
          </div>
          <button onClick={onFechar} aria-label="Fechar ofertas salvas" className="p-1 text-zinc-500 hover:text-white rounded transition cursor-pointer shrink-0">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <div className="px-4 pt-3 shrink-0 flex gap-2">
          <input
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder="Buscar por cliente, peça, marca ou tamanho (ex.: M, GG, 42)…"
            aria-label="Buscar ofertas salvas"
            className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm placeholder-zinc-500 outline-none focus:border-[#C79A54] transition-colors [color-scheme:dark]"
          />
          <button
            onClick={alternarArquivadas}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border transition cursor-pointer shrink-0 ${
              verArquivadas
                ? 'bg-[#C79A54]/20 border-[#C79A54]/50 text-[#E0B36A]'
                : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-500'
            }`}
          >
            Arquivadas
          </button>
        </div>

        {semMigration && (
          <p className="mx-4 mt-3 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 shrink-0">
            Renomear e arquivar precisam da migration da biblioteca aplicada no Supabase. Buscar, abrir e enviar já funcionam.
          </p>
        )}
        {erroAcao && (
          <p className="mx-4 mt-3 text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2 shrink-0">{erroAcao}</p>
        )}

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-2.5">
          {loading && <p className="text-sm text-zinc-500 text-center py-10">Carregando ofertas salvas…</p>}

          {!loading && erro && (
            <div className="text-center py-10">
              <p className="text-sm text-red-300">{erro}</p>
              <button
                onClick={() => carregar(busca, verArquivadas)}
                className="mt-3 px-4 py-2 rounded-lg text-sm font-semibold bg-[#C79A54] hover:bg-[#d8ac68] text-zinc-950 transition cursor-pointer"
              >
                Tentar de novo
              </button>
            </div>
          )}

          {!loading && !erro && ofertas.length === 0 && (
            <div className="text-center py-10 px-4">
              <p className="text-3xl mb-2">📦</p>
              <p className="text-sm text-zinc-400">
                {busca.trim()
                  ? `Nenhuma oferta salva combina com "${busca.trim()}".`
                  : verArquivadas
                    ? 'Nenhuma oferta arquivada.'
                    : 'Nenhuma oferta salva ainda.'}
              </p>
              {!busca.trim() && !verArquivadas && (
                <p className="text-xs text-zinc-600 mt-1.5 leading-relaxed">
                  Quando você enviar fotos de produtos pra um cliente, a oferta fica guardada aqui
                  pra reusar com outro cliente do mesmo tamanho.
                </p>
              )}
            </div>
          )}

          {!loading && !erro && ofertas.map(o => (
            <div key={o.id} className="rounded-xl border border-zinc-700/60 bg-zinc-800/60 p-3">
              <div className="flex gap-3">
                <div className="flex -space-x-3 shrink-0">
                  {o.pecas.slice(0, 3).map((p, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={`${p.estoque_id}-${i}`} src={p.foto_url} alt={p.nome}
                      className="w-14 h-14 rounded-lg object-cover border-2 border-zinc-900"
                    />
                  ))}
                  {o.pecas.length > 3 && (
                    <span className="w-14 h-14 rounded-lg bg-zinc-900 border-2 border-zinc-900 flex items-center justify-center text-xs font-bold text-[#E0B36A]">
                      +{o.pecas.length - 3}
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  {renomeandoId === o.id ? (
                    <div className="flex gap-1.5">
                      <input
                        value={nomeInput}
                        onChange={e => setNomeInput(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') salvarNome(o); if (e.key === 'Escape') setRenomeandoId(null) }}
                        placeholder="Nome da oferta (vazio volta pro automático)"
                        aria-label="Nome da oferta"
                        autoFocus
                        className="flex-1 min-w-0 bg-zinc-900 border border-[#C79A54]/60 rounded-lg px-2 py-1 text-sm outline-none [color-scheme:dark]"
                      />
                      <button
                        onClick={() => salvarNome(o)} disabled={ocupadoId === o.id}
                        className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-[#C79A54] hover:bg-[#d8ac68] text-zinc-950 disabled:opacity-40 transition cursor-pointer shrink-0"
                      >
                        Salvar
                      </button>
                      <button
                        onClick={() => setRenomeandoId(null)}
                        className="px-2.5 py-1 rounded-lg text-xs border border-zinc-700 text-zinc-400 hover:text-white transition cursor-pointer shrink-0"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm font-semibold truncate">{o.nome}</p>
                  )}
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {o.clienteNome ? `Enviada pra ${o.clienteNome} · ` : ''}{fmtData(o.createdAt)}
                    {o.status === 'aguardando_resposta' && (
                      <span className="text-amber-400"> · aguardando resposta (template enviado)</span>
                    )}
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-1 truncate">
                    {o.pecas.map(p => [p.nome, p.marca].filter(Boolean).join(' ')).join(' · ')}
                  </p>
                  <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                    {o.tamanhos.map(t => (
                      <span key={t} className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#C79A54]/15 text-[#E0B36A] border border-[#C79A54]/30">{t}</span>
                    ))}
                    <span className="text-[11px] text-zinc-500">
                      {o.pecas.length} peça{o.pecas.length > 1 ? 's' : ''}
                    </span>
                    {o.precos.comPreco > 0 && (
                      <span className="text-[11px]">
                        {o.precos.desconto > 0 && (
                          <span className="text-zinc-500 line-through mr-1">{fmtPreco(o.precos.totalDe)}</span>
                        )}
                        <span className="text-[#E0B36A] font-semibold">{fmtPreco(o.precos.totalPor)}</span>
                        {o.precos.desconto > 0 && (
                          <span className="text-emerald-400"> · −{fmtPreco(o.precos.desconto)}</span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex gap-1.5 flex-wrap mt-3">
                <button
                  onClick={() => onAbrirOferta(o.id)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C79A54] hover:bg-[#d8ac68] text-zinc-950 transition cursor-pointer"
                >
                  Enviar pra outro cliente
                </button>
                <button
                  onClick={() => onAbrirOferta(o.id)}
                  title="Abre a oferta pra ajustar preço e tamanho (e salvar se quiser)"
                  className="px-3 py-1.5 rounded-lg text-xs border border-zinc-700 text-zinc-300 hover:border-[#C79A54]/60 transition cursor-pointer"
                >
                  Editar preço/tamanho
                </button>
                <button
                  onClick={() => { setRenomeandoId(o.id); setNomeInput(o.nomeEditado ? o.nome : '') }}
                  className="px-3 py-1.5 rounded-lg text-xs border border-zinc-700 text-zinc-300 hover:border-[#C79A54]/60 transition cursor-pointer"
                >
                  Renomear
                </button>
                <button
                  onClick={() => acao(o.id, () => fetch(`/api/whatsapp/ofertas/${o.id}/duplicar`, { method: 'POST' }))}
                  disabled={ocupadoId === o.id}
                  className="px-3 py-1.5 rounded-lg text-xs border border-zinc-700 text-zinc-300 hover:border-[#C79A54]/60 disabled:opacity-40 transition cursor-pointer"
                >
                  Duplicar
                </button>
                <button
                  onClick={() => acao(o.id, patch(o.id, { arquivada: !o.arquivada }))}
                  disabled={ocupadoId === o.id}
                  className="px-3 py-1.5 rounded-lg text-xs border border-zinc-700 text-zinc-300 hover:border-[#C79A54]/60 disabled:opacity-40 transition cursor-pointer"
                >
                  {o.arquivada ? 'Desarquivar' : 'Arquivar'}
                </button>
                <button
                  onClick={() => excluir(o)}
                  disabled={ocupadoId === o.id}
                  className="px-3 py-1.5 rounded-lg text-xs border border-zinc-700 text-zinc-400 hover:text-red-400 hover:border-red-500/50 disabled:opacity-40 transition cursor-pointer"
                >
                  Excluir
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
