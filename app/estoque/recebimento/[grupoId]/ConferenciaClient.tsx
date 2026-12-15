'use client'

import { useState, useRef, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { Produto } from '../../types'
import { imageToBase64 } from '../../_utils/imageUtils'
import AvisarNovidades, { type NovidadeMarca } from '../AvisarNovidades'
import FotosReferenciaPicker from '@/app/components/FotosReferenciaPicker'
import {
  erroSemColunaReferencias, mesclarReferencias, parseReferencias,
  removerArquivosReferencia, subirReferencias,
  type FotoReferencia, type PapelReferencia, type ReferenciaPendente,
} from '@/lib/fotos-referencia'

/* ── Types ── */

type ScanResult = {
  etiqueta: {
    nome:           string | null
    marca:          string | null
    tamanho:        string | null
    cor:            string | null
    preco_venda:    number | null
    codigo_produto: string | null
  }
  match_produto_id:   string | null
  confianca:          'alta' | 'media' | 'baixa' | 'nenhuma'
  divergencias:       string[]
  ok:                 boolean
  preco_venda_esperado: number | null
}

/* ── Helpers ── */

function fBRL(v: number | null) {
  if (v == null) return '—'
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
}

function totalQtd(tamanhos: Produto['tamanhos']) {
  return tamanhos.reduce((s, t) => s + t.qtd, 0)
}

/* Extração de modelo (nome sem o tamanho no fim) — igual ao cadastro de estoque,
   pra a foto casar exatamente com as mesmas variações que a biblioteca linka. */
const SIZES_LIST = ['PLUS','EXTRA','XGG','GG','PP','XS','XL','XXL','XXXL','P','M','G','S','L','U','60','58','56','54','52','50','48','46','44','42','40','38','36','34','32']
function extractModelo(nome: string): string {
  const upper = nome.toUpperCase().trim()
  for (const t of SIZES_LIST) {
    if (upper.endsWith(' ' + t)) return nome.slice(0, nome.length - t.length - 1).trim()
  }
  return nome
}
async function compressImage(file: File): Promise<Blob> {
  return new Promise(resolve => {
    const img = document.createElement('img')
    img.onload = () => {
      const scale = Math.min(1, 1200 / img.naturalWidth)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.naturalWidth * scale)
      canvas.height = Math.round(img.naturalHeight * scale)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(b => resolve(b ?? file), 'image/jpeg', 0.85)
      URL.revokeObjectURL(img.src)
    }
    img.src = URL.createObjectURL(file)
  })
}

type ModeloFoto = {
  url: string
  fotoId: string | null
  uploading: boolean
  referencias: FotoReferencia[]
  referenciasPendentes: ReferenciaPendente[]
}

const fotoVazia = (): ModeloFoto => ({
  url: '', fotoId: null, uploading: false, referencias: [], referenciasPendentes: [],
})
type ModeloGrupo = { key: string; label: string; nome: string; marca: string | null; cor: string | null; ids: string[] }


/* ── Icons ── */

const IconCamera = ({ size = 20 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
    <circle cx="12" cy="13" r="4"/>
  </svg>
)
const IconCheck = ({ size = 14 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 18 4 13"/>
  </svg>
)
const IconX = ({ size = 18 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
)
const IconSpinner = ({ size = 16 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="animate-spin">
    <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
  </svg>
)
const IconWarning = ({ size = 14 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
    <path d="M12 9v4"/><path d="M12 17h.01"/>
  </svg>
)
const IconBack = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="15 18 9 12 15 6"/>
  </svg>
)
const IconTrash = ({ size = 16 }: { size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
  </svg>
)

/* ── Component ── */

export default function ConferenciaClient({
  user,
  grupoId,
  produtos,
  modo = 'dono',
}: {
  user: { id: string; email: string }
  grupoId: string
  produtos: Produto[]
  modo?: 'dono' | 'funcionaria'
}) {
  const supabase = createClient()
  const router   = useRouter()
  const scanRef  = useRef<HTMLInputElement>(null)

  const COUNTS_KEY = `conferencia_counts_${grupoId}`

  // Contagens escaneadas (persistidas em localStorage)
  const [counts, setCounts] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem(COUNTS_KEY) ?? '{}') } catch { return {} }
  })

  // Estado do scan atual
  const [scanning,         setScanning]         = useState(false)
  const [scanResult,       setScanResult]        = useState<ScanResult | null>(null)
  const [scanError,        setScanError]         = useState('')
  const [selectedProdId,   setSelectedProdId]    = useState<string>('')  // match manual
  const [priceDecision,    setPriceDecision]     = useState<'pending' | 'accepted' | 'ignored'>('pending')

  // Estado de fechamento
  const [closing,          setClosing]           = useState(false)
  const [showCloseConfirm, setShowCloseConfirm]  = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleting,          setDeleting]          = useState(false)
  const [toast,            setToast]             = useState<{ msg: string; type: 'success' | 'error' } | null>(null)
  const [showNovidades,    setShowNovidades]      = useState(false)
  const [novidades,        setNovidades]          = useState<NovidadeMarca[]>([])

  useEffect(() => {
    localStorage.setItem(COUNTS_KEY, JSON.stringify(counts))
  }, [counts, COUNTS_KEY])

  function showToast(msg: string, type: 'success' | 'error' = 'success') {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4000)
  }

  /* ── Fotos por modelo (uma foto vale pra todos os tamanhos) ── */

  const modelos = useMemo<ModeloGrupo[]>(() => {
    const map = new Map<string, ModeloGrupo>()
    for (const p of produtos) {
      const modelo = extractModelo(p.nome)
      const key = `${modelo.toLowerCase()}||${(p.marca ?? '').toLowerCase().trim()}||${(p.cor ?? '').toLowerCase().trim()}`
      const g = map.get(key)
      if (g) g.ids.push(p.id)
      else map.set(key, { key, label: modelo, nome: p.nome, marca: p.marca, cor: p.cor, ids: [p.id] })
    }
    return [...map.values()]
  }, [produtos])

  const [fotos, setFotos] = useState<Record<string, ModeloFoto>>({})

  // Carrega fotos já vinculadas a esses produtos (ex.: reabrir a conferência)
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const consulta = (colunas: string) => supabase
        .from('biblioteca_fotos').select(colunas).eq('user_id', user.id)
      let { data, error } = await consulta('id, url, estoque_ids, fotos_referencia')
      if (erroSemColunaReferencias(error)) {
        ;({ data, error } = await consulta('id, url, estoque_ids'))
      }
      if (cancelled || !data) return
      const linhas = data as unknown as {
        id: string; url: string; estoque_ids: string[]; fotos_referencia?: unknown
      }[]
      setFotos(prev => {
        const next = { ...prev }
        for (const m of modelos) {
          const hit = linhas.find(f => Array.isArray(f.estoque_ids) && f.estoque_ids.some(id => m.ids.includes(id)))
          if (hit) {
            next[m.key] = {
              ...(prev[m.key] ?? fotoVazia()),
              url: hit.url,
              fotoId: hit.id,
              uploading: false,
              referencias: parseReferencias(hit.fotos_referencia),
            }
          }
        }
        return next
      })
    })()
    return () => { cancelled = true }
  }, [modelos, supabase, user.id])

  async function uploadFotoModelo(m: ModeloGrupo, file: File) {
    const atual = fotos[m.key] ?? fotoVazia()
    setFotos(prev => ({ ...prev, [m.key]: { ...(prev[m.key] ?? fotoVazia()), uploading: true } }))
    try {
      const compressed = await compressImage(file)
      const path = `${user.id}/${Date.now()}.jpg`
      const { data: up, error: upErr } = await supabase.storage.from('biblioteca').upload(path, compressed, { contentType: 'image/jpeg' })
      if (upErr) throw new Error(upErr.message)
      const { data: { publicUrl } } = supabase.storage.from('biblioteca').getPublicUrl(up.path)

      /* Fotos extras escolhidas sobem junto; as já salvas continuam
         valendo (a nova ganha do mesmo papel). */
      const novasReferencias = await subirReferencias(
        supabase, user.id, atual.referenciasPendentes, compressImage,
      )
      const { finais: referencias, substituidas } = mesclarReferencias(atual.referencias, novasReferencias)

      // Vincula a foto a TODAS as variações do mesmo modelo+marca+cor (só o tamanho muda)
      const modelo = extractModelo(m.nome)
      const marcaAlvo = (m.marca ?? '').toLowerCase().trim()
      const corAlvo = (m.cor ?? '').toLowerCase().trim()
      const { data: allEstoque } = await supabase.from('estoque').select('id, nome, marca, cor').eq('user_id', user.id)
      const variantIds = (allEstoque ?? [])
        .filter(v =>
          extractModelo(v.nome).toLowerCase() === modelo.toLowerCase() &&
          (v.marca ?? '').toLowerCase().trim() === marcaAlvo &&
          (v.cor ?? '').toLowerCase().trim() === corAlvo
        )
        .map(v => v.id)
      for (const id of m.ids) if (!variantIds.includes(id)) variantIds.push(id)

      const existing = atual.fotoId
      let fotoId = existing
      let referenciasGuardadas = true
      if (existing) {
        /* Foto nova/trocada aguarda melhoria da Muse; sem a migration
           no banco, salva do jeito antigo. */
        const melhoria = { status_foto: 'pendente', url_original: publicUrl, storage_path_original: path, melhorada_em: null }
        let { error } = await supabase.from('biblioteca_fotos')
          .update({ url: publicUrl, storage_path: path, estoque_ids: variantIds, ...melhoria, fotos_referencia: referencias }).eq('id', existing)
        if (erroSemColunaReferencias(error)) {
          referenciasGuardadas = false
          await removerArquivosReferencia(supabase, novasReferencias)
          const retry = await supabase.from('biblioteca_fotos')
            .update({ url: publicUrl, storage_path: path, estoque_ids: variantIds, ...melhoria }).eq('id', existing)
          error = retry.error
        }
        if (error) {
          const retry = await supabase.from('biblioteca_fotos')
            .update({ url: publicUrl, storage_path: path, estoque_ids: variantIds }).eq('id', existing)
          error = retry.error
        }
        if (error) throw new Error(error.message)
      } else {
        const base = { user_id: user.id, url: publicUrl, storage_path: path, modelo, marca: m.marca, estoque_ids: variantIds }
        const melhoria = { status_foto: 'pendente', url_original: publicUrl, storage_path_original: path }
        let { data: novo, error } = await supabase.from('biblioteca_fotos')
          .insert({ ...base, ...melhoria, fotos_referencia: referencias }).select('id').maybeSingle()
        if (erroSemColunaReferencias(error)) {
          referenciasGuardadas = false
          await removerArquivosReferencia(supabase, novasReferencias)
          const retry = await supabase.from('biblioteca_fotos')
            .insert({ ...base, ...melhoria }).select('id').maybeSingle()
          novo = retry.data; error = retry.error
        }
        if (error) {
          const retry = await supabase.from('biblioteca_fotos').insert(base).select('id').maybeSingle()
          novo = retry.data; error = retry.error
        }
        if (error) throw new Error(error.message)
        fotoId = novo?.id ?? null
      }
      if (referenciasGuardadas) await removerArquivosReferencia(supabase, substituidas)
      atual.referenciasPendentes.forEach(r => URL.revokeObjectURL(r.preview))
      setFotos(prev => ({
        ...prev,
        [m.key]: {
          url: publicUrl,
          fotoId,
          uploading: false,
          referencias: referenciasGuardadas ? referencias : atual.referencias,
          referenciasPendentes: [],
        },
      }))
      if (!referenciasGuardadas && novasReferencias.length > 0) {
        showToast('Foto salva, mas as fotos de referência ainda não estão ativadas no banco.', 'error')
      } else {
        showToast(m.ids.length > 1 ? 'Foto salva — vale pra todos os tamanhos' : 'Foto salva')
      }
    } catch {
      setFotos(prev => ({ ...prev, [m.key]: { ...(prev[m.key] ?? fotoVazia()), uploading: false } }))
      showToast('Não consegui subir a foto. Tente de novo.', 'error')
    }
  }

  /* Foto extra com a principal já salva: sobe na hora, liga à mesma
     foto e devolve pra fila de melhoria. Sem principal ainda, fica
     aguardando e sobe junto com ela. */
  async function handleReferenciasModelo(m: ModeloGrupo, novas: ReferenciaPendente[]) {
    const atual = fotos[m.key] ?? fotoVazia()
    const adicionou = novas.some(n => !atual.referenciasPendentes.some(a => a.papel === n.papel && a.file === n.file))
    setFotos(prev => ({
      ...prev,
      [m.key]: { ...(prev[m.key] ?? fotoVazia()), referenciasPendentes: novas },
    }))
    if (!adicionou || !atual.fotoId) return
    setFotos(prev => ({ ...prev, [m.key]: { ...(prev[m.key] ?? fotoVazia()), uploading: true } }))
    try {
      const subidas = await subirReferencias(supabase, user.id, novas, compressImage)
      const { finais, substituidas } = mesclarReferencias(atual.referencias, subidas)
      const { error } = await supabase.from('biblioteca_fotos')
        .update({ fotos_referencia: finais, status_foto: 'pendente', melhorada_em: null })
        .eq('id', atual.fotoId)
      if (erroSemColunaReferencias(error)) {
        await removerArquivosReferencia(supabase, subidas)
        novas.forEach(r => URL.revokeObjectURL(r.preview))
        setFotos(prev => ({
          ...prev,
          [m.key]: { ...(prev[m.key] ?? fotoVazia()), uploading: false, referenciasPendentes: [] },
        }))
        showToast('Fotos de referência ainda não estão ativadas no banco.', 'error')
        return
      }
      if (error) throw new Error(error.message)
      await removerArquivosReferencia(supabase, substituidas)
      novas.forEach(r => URL.revokeObjectURL(r.preview))
      setFotos(prev => ({
        ...prev,
        [m.key]: {
          ...(prev[m.key] ?? fotoVazia()),
          uploading: false,
          referencias: finais,
          referenciasPendentes: [],
        },
      }))
      showToast('Referência salva — foto na fila de melhoria da Muse 📸')
    } catch {
      setFotos(prev => ({ ...prev, [m.key]: { ...(prev[m.key] ?? fotoVazia()), uploading: false } }))
      showToast('Não consegui subir a foto de referência. Tente de novo.', 'error')
    }
  }

  async function removerReferenciaModelo(m: ModeloGrupo, papel: PapelReferencia) {
    const atual = fotos[m.key] ?? fotoVazia()
    const alvo = atual.referencias.find(r => r.papel === papel)
    if (!alvo) return
    if (atual.fotoId) {
      const restantes = atual.referencias.filter(r => r.papel !== papel)
      const { error } = await supabase.from('biblioteca_fotos')
        .update({ fotos_referencia: restantes }).eq('id', atual.fotoId)
      if (error) { showToast(error.message, 'error'); return }
    }
    await removerArquivosReferencia(supabase, [alvo])
    setFotos(prev => ({
      ...prev,
      [m.key]: {
        ...(prev[m.key] ?? fotoVazia()),
        referencias: (prev[m.key]?.referencias ?? []).filter(r => r.papel !== papel),
      },
    }))
    showToast('Foto de referência removida')
  }

  /* ── Scan ── */

  async function handleScanFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''

    setScanning(true)
    setScanResult(null)
    setScanError('')
    setSelectedProdId('')
    setPriceDecision('pending')

    try {
      const base64 = await imageToBase64(file)
      const res = await fetch('/api/conferencia-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grupoId, image: base64, mediaType: 'image/jpeg' }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data: ScanResult = await res.json()
      if ('error' in data) throw new Error((data as { error: string }).error)

      setScanResult(data)
      setSelectedProdId(data.match_produto_id ?? '')

      // Se a etiqueta traz preço e o produto não tem preço ainda (ou é diferente),
      // já deixa marcado pra atualizar — é o que o lojista quer ao receber a mercadoria.
      const etiq = data.etiqueta?.preco_venda ?? null
      const atual = data.preco_venda_esperado ?? null
      const precisaPreco = etiq != null && etiq > 0 &&
        (atual == null || atual <= 0 || Math.abs(etiq - atual) > 0.01)
      setPriceDecision(precisaPreco && modo !== 'funcionaria' ? 'accepted' : 'pending')
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Erro ao escanear etiqueta')
    } finally {
      setScanning(false)
    }
  }

  /* ── Confirmar scan ── */

  async function confirmScan() {
    const prodId = selectedProdId || scanResult?.match_produto_id
    if (!prodId) { setScanError('Selecione o produto correspondente antes de confirmar.'); return }

    // Atualiza preço de venda se o usuário aceitou (funcionária nunca altera preço)
    if (modo !== 'funcionaria' && priceDecision === 'accepted' && scanResult?.etiqueta.preco_venda != null) {
      const { error } = await supabase
        .from('estoque')
        .update({ preco_venda: scanResult.etiqueta.preco_venda })
        .eq('id', prodId)
      if (error) { showToast('Erro ao atualizar preço.', 'error'); return }
      showToast('Preço de venda atualizado.')
    }

    setCounts(prev => ({ ...prev, [prodId]: (prev[prodId] ?? 0) + 1 }))
    setScanResult(null)
    setScanError('')
    setSelectedProdId('')
    setPriceDecision('pending')
  }

  /* ── Fechar conferência ── */

  async function closeConferencia(force = false) {
    const totalEsperado = produtos.reduce((s, p) => s + totalQtd(p.tamanhos), 0)
    const totalScanned  = Object.values(counts).reduce((s, n) => s + n, 0)

    if (!force && totalScanned < totalEsperado) {
      setShowCloseConfirm(true)
      return
    }

    setClosing(true)
    const ids = produtos.map(p => p.id)

    // Atualiza em lotes de 50 para evitar URL muito longa
    for (let i = 0; i < ids.length; i += 50) {
      const { error } = await supabase
        .from('estoque')
        .update({ status: 'disponivel' })
        .in('id', ids.slice(i, i + 50))
      if (error) { showToast('Erro ao fechar conferência.', 'error'); setClosing(false); return }
    }

    // Novidades por marca: "chegou Aramis → avisar quem curte Aramis?"
    let marcas: NovidadeMarca[] = []
    try {
      const res = await fetch('/api/conferencia/novidades', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grupoId }),
      })
      const d = await res.json()
      if (d?.ok && Array.isArray(d.marcas)) marcas = d.marcas
    } catch { /* segue sem novidades */ }

    setClosing(false)
    if (marcas.length > 0) { setNovidades(marcas); setShowNovidades(true); return }
    finalizarConferencia()
  }

  function finalizarConferencia() {
    try { localStorage.removeItem(COUNTS_KEY); localStorage.removeItem(`nfe_grupo_${grupoId}`) } catch { /* ignore */ }
    router.push('/estoque')
  }

  /* ── Excluir nota ── */

  async function deleteNota() {
    setDeleting(true)
    const { error } = await supabase
      .from('estoque')
      .delete()
      .eq('nfe_grupo_id', grupoId)
      .eq('user_id', user.id)
      .eq('status', 'aguardando_recebimento')
    if (error) {
      showToast('Erro ao excluir a nota fiscal.', 'error')
      setDeleting(false)
      return
    }
    try {
      localStorage.removeItem(COUNTS_KEY)
      localStorage.removeItem(`nfe_grupo_${grupoId}`)
    } catch { /* ignore */ }
    router.push('/estoque/recebimento')
  }

  /* ── Derived ── */

  const totalEsperado = produtos.reduce((s, p) => s + totalQtd(p.tamanhos), 0)
  const totalScanned  = Object.values(counts).reduce((s, n) => s + n, 0)
  const allDone       = totalScanned >= totalEsperado

  const matchedProduto = scanResult?.match_produto_id
    ? produtos.find(p => p.id === scanResult.match_produto_id)
    : null

  const resolvedProduto = selectedProdId
    ? produtos.find(p => p.id === selectedProdId)
    : matchedProduto

  // Preço atual do produto no banco (produtos vindos da NF-e costumam entrar sem preço de venda)
  const precoAtual = scanResult?.preco_venda_esperado ?? null
  const temPrecoAtual = precoAtual != null && precoAtual > 0
  const precoEtiqueta = scanResult?.etiqueta.preco_venda ?? null
  // Ação de preço quando a etiqueta traz preço e ou o produto não tem preço ainda, ou é diferente
  const priceActionable = scanResult != null
    && modo !== 'funcionaria'   // funcionária não define/altera preço
    && precoEtiqueta != null && precoEtiqueta > 0
    && (!temPrecoAtual || Math.abs(precoEtiqueta - (precoAtual ?? 0)) > 0.01)

  const confiancaColor: Record<ScanResult['confianca'], string> = {
    alta:    'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    media:   'text-amber-400 bg-amber-500/10 border-amber-500/20',
    baixa:   'text-orange-400 bg-orange-500/10 border-orange-500/20',
    nenhuma: 'text-red-400 bg-red-500/10 border-red-500/20',
  }
  const confiancaLabel: Record<ScanResult['confianca'], string> = {
    alta: 'Alta confiança', media: 'Confiança média', baixa: 'Baixa confiança', nenhuma: 'Sem correspondência',
  }

  return (
    <div className="min-h-screen bg-[#09090b] text-white">
      <main className="max-w-7xl mx-auto px-6 py-8">

        {/* Title row */}
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="flex items-center gap-3">
            <Link href="/estoque/recebimento" className="p-2 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition shrink-0">
              <IconBack />
            </Link>
            <div>
              <h1 className="text-2xl font-bold">Conferência de Recebimento</h1>
              <p className="text-zinc-500 text-sm mt-0.5">
                {produtos[0]?.marca ?? 'NF-e'} ·{' '}
                <span className={allDone ? 'text-emerald-400' : 'text-amber-400'}>
                  {totalScanned}/{totalEsperado} itens conferidos
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowDeleteConfirm(true)}
              disabled={closing || deleting}
              title="Excluir nota e produtos"
              className="flex items-center gap-2 text-sm font-medium text-red-400 hover:text-red-300 border border-red-500/20 hover:border-red-500/40 bg-red-500/5 hover:bg-red-500/10 disabled:opacity-50 rounded-lg px-4 py-2.5 transition cursor-pointer"
            >
              <IconTrash size={15}/>
              <span className="hidden sm:inline">Excluir nota</span>
            </button>
            <button
              onClick={() => closeConferencia()}
              disabled={closing || deleting}
              className="flex items-center gap-2 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-60 rounded-lg px-5 py-2.5 transition cursor-pointer"
            >
              {closing ? <><IconSpinner size={14}/> Fechando...</> : 'Fechar Conferência'}
            </button>
          </div>
        </div>

        {/* Toast */}
        {toast && (
          <div className={`mb-5 flex items-center gap-2 text-sm rounded-lg px-4 py-2.5 border ${
            toast.type === 'success'
              ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
              : 'text-red-400 bg-red-500/10 border-red-500/20'
          }`}>
            {toast.type === 'success' ? <IconCheck /> : <IconX size={14}/>}
            {toast.msg}
          </div>
        )}

        {/* Progress bar */}
        <div className="mb-6 bg-zinc-900 border border-zinc-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-sm mb-2">
            <span className="text-zinc-400">Progresso da conferência</span>
            <span className={`font-semibold ${allDone ? 'text-emerald-400' : 'text-zinc-300'}`}>
              {totalScanned} / {totalEsperado}
            </span>
          </div>
          <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${allDone ? 'bg-emerald-500' : 'bg-[#C79A54]'}`}
              style={{ width: `${Math.min(100, (totalScanned / Math.max(totalEsperado, 1)) * 100)}%` }}
            />
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">

          {/* ── Coluna esquerda: Lista de produtos + fotos ── */}
          <div className="flex flex-col gap-6">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-800">
              <h2 className="font-semibold text-sm">Produtos da NF-e</h2>
            </div>
            <div className="divide-y divide-zinc-800/60 max-h-[500px] overflow-y-auto">
              {produtos.map(p => {
                const esperado  = totalQtd(p.tamanhos)
                const scanned   = counts[p.id] ?? 0
                const done      = scanned >= esperado
                const over      = scanned > esperado
                return (
                  <div key={p.id} className={`px-5 py-3.5 flex items-center gap-3 transition ${resolvedProduto?.id === p.id ? 'bg-[#C79A54]/5 border-l-2 border-[#C79A54]' : ''}`}>
                    <div className={`w-7 h-7 rounded-full border flex items-center justify-center shrink-0 text-xs font-bold transition ${
                      done ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                           : 'bg-zinc-800 border-zinc-700 text-zinc-500'
                    }`}>
                      {done ? <IconCheck size={12}/> : scanned > 0 ? scanned : '○'}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{p.nome}</p>
                      {p.codigo_produto && <p className="text-xs text-zinc-500 font-mono">{p.codigo_produto}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`text-sm font-semibold ${over ? 'text-amber-400' : done ? 'text-emerald-400' : 'text-zinc-400'}`}>
                        {scanned}/{esperado}
                      </p>
                      {over && <p className="text-xs text-amber-500">excesso</p>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Fotos dos produtos — uma por modelo, vale pra todos os tamanhos */}
          {modelos.length > 0 && (
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-zinc-800">
                <h2 className="font-semibold text-sm">Fotos dos produtos</h2>
                <p className="text-xs text-zinc-500 mt-0.5">Uma foto principal por modelo — vale pra todos os tamanhos (P, M, G…). Se quiser, junte até 2 fotos de referência (detalhes e tecido) pra Muse montar a foto final mais real.</p>
              </div>
              <div className="divide-y divide-zinc-800/60 max-h-[560px] overflow-y-auto">
                {modelos.map(m => {
                  const f = fotos[m.key]
                  const sub = [m.marca, m.cor].filter(Boolean).join(' · ')
                  return (
                    <div key={m.key} className="px-5 py-3.5 flex flex-col gap-3">
                      <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-lg bg-zinc-800 border border-zinc-700 overflow-hidden shrink-0 flex items-center justify-center text-zinc-600">
                        {f?.url
                          ? <img src={f.url} alt="" className="w-full h-full object-cover" />
                          : <IconCamera />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{m.label}</p>
                        <p className="text-xs text-zinc-500 truncate">
                          {sub || '—'}{m.ids.length > 1 && ` · ${m.ids.length} tamanhos`}
                        </p>
                      </div>
                      <label className={`shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg border cursor-pointer transition ${
                        f?.uploading ? 'opacity-50 pointer-events-none border-zinc-700 text-zinc-500'
                        : f?.url ? 'border-zinc-700 text-zinc-300 hover:border-[#C79A54]/50 hover:text-white'
                        : 'border-[#C79A54]/40 text-[#E0B36A] bg-[#C79A54]/10 hover:bg-[#C79A54]/15'
                      }`}>
                        {f?.uploading ? 'Enviando…' : f?.url ? 'Trocar' : 'Adicionar foto'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={e => { const file = e.target.files?.[0]; if (file) uploadFotoModelo(m, file); e.target.value = '' }}
                        />
                      </label>
                      </div>
                      <FotosReferenciaPicker
                        pendentes={f?.referenciasPendentes ?? []}
                        salvas={f?.referencias ?? []}
                        onChange={novas => handleReferenciasModelo(m, novas)}
                        onRemoverSalva={papel => removerReferenciaModelo(m, papel)}
                        disabled={f?.uploading ?? false}
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          </div>

          {/* ── Coluna direita: Scan e resultado ── */}
          <div className="flex flex-col gap-4">

            {/* Botão de scan */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
              <input
                ref={scanRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={handleScanFile}
              />
              <button
                onClick={() => { setScanResult(null); setScanError(''); scanRef.current?.click() }}
                disabled={scanning}
                className="w-full flex items-center gap-3 border border-dashed border-zinc-700 hover:border-[#C79A54]/60 bg-zinc-800/30 hover:bg-[#C79A54]/5 rounded-xl px-5 py-5 transition group cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <div className="w-12 h-12 rounded-xl bg-zinc-800 group-hover:bg-[#C79A54]/10 border border-zinc-700 group-hover:border-[#C79A54]/30 flex items-center justify-center shrink-0 transition text-zinc-400 group-hover:text-[#E0B36A]">
                  {scanning ? <IconSpinner size={20}/> : <IconCamera />}
                </div>
                <div className="text-left">
                  <p className="font-semibold text-zinc-200 group-hover:text-white transition text-sm">
                    {scanning ? 'Analisando etiqueta...' : 'Escanear etiqueta'}
                  </p>
                  <p className="text-xs text-zinc-600 mt-0.5">Tire uma foto da etiqueta do produto recebido</p>
                </div>
                <div className="ml-auto shrink-0">
                  <span className="text-xs text-[#C79A54] font-semibold px-2 py-1 bg-[#C79A54]/10 border border-[#C79A54]/20 rounded-md">IA</span>
                </div>
              </button>
            </div>

            {/* Erro de scan */}
            {scanError && (
              <div className="flex items-center gap-2 text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
                <IconX size={14}/>{scanError}
              </div>
            )}

            {/* Resultado do scan */}
            {scanResult && (
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
                  <h3 className="font-semibold text-sm">Resultado da análise</h3>
                  <button onClick={() => { setScanResult(null); setScanError('') }} className="p-1 text-zinc-500 hover:text-white rounded transition cursor-pointer">
                    <IconX size={14}/>
                  </button>
                </div>

                <div className="p-5 flex flex-col gap-4">

                  {/* Etiqueta lida */}
                  <div className="bg-zinc-800/50 rounded-xl p-4">
                    <p className="text-xs text-zinc-500 uppercase tracking-wider font-semibold mb-2">Etiqueta lida</p>
                    <p className="font-semibold">{scanResult.etiqueta.nome ?? 'Nome não identificado'}</p>
                    <div className="flex flex-wrap gap-2 mt-2">
                      {scanResult.etiqueta.marca        && <span className="text-xs text-zinc-400 bg-zinc-700 px-2 py-0.5 rounded">{scanResult.etiqueta.marca}</span>}
                      {scanResult.etiqueta.tamanho      && <span className="text-xs text-zinc-400 bg-zinc-700 px-2 py-0.5 rounded">{scanResult.etiqueta.tamanho}</span>}
                      {scanResult.etiqueta.cor          && <span className="text-xs text-zinc-400 bg-zinc-700 px-2 py-0.5 rounded">{scanResult.etiqueta.cor}</span>}
                      {scanResult.etiqueta.codigo_produto && <span className="text-xs text-zinc-500 font-mono bg-zinc-700 px-2 py-0.5 rounded">{scanResult.etiqueta.codigo_produto}</span>}
                    </div>
                  </div>

                  {/* Match */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs text-zinc-500 uppercase tracking-wider font-semibold">Produto na nota</p>
                      {scanResult.confianca !== 'nenhuma' && (
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded border ${confiancaColor[scanResult.confianca]}`}>
                          {confiancaLabel[scanResult.confianca]}
                        </span>
                      )}
                    </div>

                    {/* Seleção manual */}
                    <select
                      value={selectedProdId || scanResult.match_produto_id || ''}
                      onChange={e => setSelectedProdId(e.target.value)}
                      className="w-full bg-zinc-800 border border-zinc-700 text-white text-sm rounded-lg px-3 py-2 outline-none focus:border-[#C79A54] cursor-pointer [color-scheme:dark]"
                    >
                      <option value="">— Selecionar produto da nota —</option>
                      {produtos.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.nome}{p.codigo_produto ? ` (${p.codigo_produto})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Divergências */}
                  {scanResult.divergencias.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <p className="text-xs text-zinc-500 uppercase tracking-wider font-semibold">Divergências detectadas</p>
                      {scanResult.divergencias.map((d, i) => (
                        <div key={i} className="flex items-start gap-2 text-sm text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
                          <IconWarning size={14} />
                          <span>{d}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Preço de venda — definir (produto novo sem preço) ou atualizar */}
                  {priceActionable && (
                    <div className={`rounded-xl p-4 border ${priceDecision === 'ignored' ? 'bg-zinc-800/40 border-zinc-700' : 'bg-yellow-500/5 border-yellow-500/20'}`}>
                      <p className={`text-xs font-semibold uppercase tracking-wider mb-3 ${priceDecision === 'ignored' ? 'text-zinc-400' : 'text-yellow-400'}`}>
                        {temPrecoAtual ? 'Preço diferente detectado' : 'Preço de venda na etiqueta'}
                      </p>
                      <div className="flex items-center justify-between text-sm mb-3">
                        <div>
                          <p className="text-zinc-500 text-xs">Na etiqueta</p>
                          <p className="font-bold text-white text-base">{fBRL(precoEtiqueta)}</p>
                        </div>
                        <div className="text-zinc-700">→</div>
                        <div className="text-right">
                          <p className="text-zinc-500 text-xs">{temPrecoAtual ? 'Preço atual' : 'Produto sem preço'}</p>
                          <p className="font-bold text-zinc-400 text-base">{temPrecoAtual ? fBRL(precoAtual) : '—'}</p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setPriceDecision('accepted')}
                          className={`flex-1 text-xs font-semibold rounded-lg py-2 transition cursor-pointer border ${
                            priceDecision === 'accepted'
                              ? 'bg-yellow-500/25 border-yellow-500/40 text-yellow-300'
                              : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {temPrecoAtual ? 'Atualizar preço' : 'Usar este preço'}
                        </button>
                        <button
                          onClick={() => setPriceDecision('ignored')}
                          className={`flex-1 text-xs font-semibold rounded-lg py-2 transition cursor-pointer border ${
                            priceDecision === 'ignored'
                              ? 'bg-zinc-700 border-zinc-600 text-white'
                              : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-white'
                          }`}
                        >
                          Manter
                        </button>
                      </div>
                      {priceDecision === 'accepted' && (
                        <p className="text-xs text-emerald-400 mt-2 flex items-center gap-1.5">
                          <IconCheck size={12}/> Preço será {temPrecoAtual ? 'atualizado' : 'definido'} para {fBRL(precoEtiqueta)} ao confirmar
                        </p>
                      )}
                    </div>
                  )}

                  {/* Confirm / cancel */}
                  <div className="flex gap-3 pt-1">
                    <button
                      onClick={() => { setScanResult(null); setScanError('') }}
                      className="text-sm text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg px-4 py-2.5 transition cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={confirmScan}
                      disabled={!resolvedProduto}
                      className="flex-1 flex items-center justify-center gap-2 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg py-2.5 transition cursor-pointer"
                    >
                      <IconCheck size={15}/>
                      Confirmar scan
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Placeholder quando sem scan */}
            {!scanResult && !scanning && !scanError && (
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-8 flex flex-col items-center gap-3 text-center">
                <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center text-zinc-600">
                  <IconCamera size={22}/>
                </div>
                <p className="text-sm text-zinc-500">Escaneie uma etiqueta para verificar o produto recebido</p>
              </div>
            )}

          </div>
        </div>

      </main>

      {/* ── Modal de confirmação de exclusão ── */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/25 flex items-center justify-center text-red-400 shrink-0">
                <IconTrash size={18}/>
              </div>
              <div>
                <h3 className="font-bold">Excluir nota fiscal?</h3>
                <p className="text-zinc-500 text-sm">{produtos.length} produto{produtos.length !== 1 ? 's' : ''} serão removidos do estoque</p>
              </div>
            </div>
            <p className="text-sm text-zinc-400 mb-5">
              Todos os produtos importados desta NF-e que ainda estão aguardando conferência serão <strong className="text-red-400">permanentemente excluídos</strong> do estoque. Essa ação não pode ser desfeita.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowDeleteConfirm(false)}
                disabled={deleting}
                className="flex-1 text-sm text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg py-2.5 transition cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={() => { setShowDeleteConfirm(false); deleteNota() }}
                disabled={deleting}
                className="flex-1 text-sm font-semibold bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 text-red-400 rounded-lg py-2.5 transition cursor-pointer disabled:opacity-50"
              >
                {deleting ? <><IconSpinner size={13}/> Excluindo...</> : 'Sim, excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal de confirmação de fechamento ── */}
      {showCloseConfirm && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-400 shrink-0">
                <IconWarning size={18}/>
              </div>
              <div>
                <h3 className="font-bold">Conferência incompleta</h3>
                <p className="text-zinc-500 text-sm">{totalScanned} de {totalEsperado} itens conferidos</p>
              </div>
            </div>
            <p className="text-sm text-zinc-400 mb-5">
              Ainda há itens não conferidos. Fechar agora marcará todos os produtos como disponíveis, independentemente da conferência.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowCloseConfirm(false)}
                className="flex-1 text-sm text-zinc-400 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg py-2.5 transition cursor-pointer"
              >
                Continuar conferindo
              </button>
              <button
                onClick={() => { setShowCloseConfirm(false); closeConferencia(true) }}
                disabled={closing}
                className="flex-1 text-sm font-semibold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-amber-400 rounded-lg py-2.5 transition cursor-pointer disabled:opacity-50"
              >
                {closing ? 'Fechando...' : 'Fechar mesmo assim'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Avisar novidades por marca (após fechar a conferência) ── */}
      {showNovidades && (
        <AvisarNovidades
          marcas={novidades}
          onClose={() => { setShowNovidades(false); finalizarConferencia() }}
        />
      )}
    </div>
  )
}
