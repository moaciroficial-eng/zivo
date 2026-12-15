'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useConfirm } from '@/app/components/useConfirm'

function applyParamsToForm(base: FormState, sp: Record<string, string | undefined>): FormState {
  const next = { ...base }
  if (sp.nome)     next.nome  = sp.nome
  if (sp.marca)    next.marca = sp.marca
  const cat = sp.categoria as Produto['categoria'] | undefined
  if (cat && ['camiseta','blusa','camisa','regata','calca','bermuda','polo','tenis','chinelo','cueca','meia','bone','acessorios','outros'].includes(cat)) {
    next.categoria  = cat
    next.tamanhos   = []
    next.qtd_outros = '0'
    if (sp.tamanho && cat !== 'outros' && SIZE_OPTIONS[cat].includes(sp.tamanho))
      next.tamanhos = [{ tamanho: sp.tamanho, qtd: 1 }]
  }
  if (sp.preco_venda)    next.preco_venda    = sp.preco_venda
  if (sp.preco_custo)    next.preco_custo    = sp.preco_custo
  if (sp.codigo_produto) next.codigo_produto = sp.codigo_produto
  if (sp.cor)            next.cor            = sp.cor
  return next
}
import { createClient } from '@/lib/supabase/client'
import type { Produto, TamanhoQtd } from '../types'
import FotosReferenciaPicker from '@/app/components/FotosReferenciaPicker'
import {
  erroSemColunaReferencias, mesclarReferencias, parseReferencias,
  removerArquivosReferencia, subirReferencias,
  type FotoReferencia, type PapelReferencia, type ReferenciaPendente,
} from '@/lib/fotos-referencia'

/* ── Types ── */

type FormState = {
  nome: string
  marca: string
  codigo_produto: string
  cor: string
  genero: 'M' | 'F' | 'U' | 'I' | ''
  categoria: Produto['categoria'] | ''
  manga: 'curta' | 'longa' | ''
  tamanhos: TamanhoQtd[]
  qtd_outros: string
  preco_custo: string
  preco_venda: string
  ncm: string
  cfop: string
  icms: string
  pis: string
  cofins: string
  cest: string
}


/* ── Constants ── */

const SIZE_OPTIONS: Record<Produto['categoria'], string[]> = {
  camiseta: ['PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG'],
  blusa:    ['PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG'],
  camisa:   ['PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG'],
  regata:   ['PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG'],
  /* Calça e bermuda existem nos dois padrões: numeração (jeans/alfaiataria)
     e letras (moletom/jogger/elástico) — mostra os dois, escolhe o da peça */
  calca:    ['34', '36', '38', '40', '42', '44', '46', '48', '50', 'PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG'],
  bermuda:  ['PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG', '36', '38', '40', '42', '44', '46', '48'],
  polo:     ['PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG'],
  tenis:    ['34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44'],
  chinelo:  ['34/35', '36/37', '37/38', '39/40', '41/42', '43/44'],
  cueca:    ['PP', 'P', 'M', 'G', 'GG', 'XGG', 'XXG'],
  meia:     ['Único', '35/38', '39/42', '43/46'],
  bone:     ['Único'],
  acessorios: ['Único'],
  outros:   [],
}

const CAT_LABEL: Record<Produto['categoria'], string> = {
  camiseta: 'Camiseta',
  blusa:    'Blusa',
  camisa:   'Camisa',
  regata:   'Regata',
  calca:    'Calça',
  bermuda:  'Bermuda',
  polo:     'Polo',
  tenis:    'Tênis',
  chinelo:  'Chinelos',
  cueca:    'Cueca',
  meia:     'Meia',
  bone:     'Boné',
  acessorios: 'Acessórios',
  outros:   'Outros',
}

const CAT_COLOR: Record<Produto['categoria'], string> = {
  camiseta: 'bg-[#C79A54]/15 text-[#E0B36A] border-[#C79A54]/25',
  blusa:    'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/25',
  camisa:   'bg-orange-500/15 text-orange-300 border-orange-500/25',
  regata:   'bg-rose-500/15 text-rose-300 border-rose-500/25',
  calca:    'bg-blue-500/15 text-blue-300 border-blue-500/25',
  bermuda:  'bg-cyan-500/15 text-cyan-300 border-cyan-500/25',
  polo:     'bg-sky-500/15 text-sky-300 border-sky-500/25',
  tenis:    'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
  chinelo:  'bg-amber-500/15 text-amber-300 border-amber-500/25',
  cueca:    'bg-[#A67C3D]/15 text-[#E0B36A] border-[#A67C3D]/25',
  meia:     'bg-teal-500/15 text-teal-300 border-teal-500/25',
  bone:     'bg-lime-500/15 text-lime-300 border-lime-500/25',
  acessorios: 'bg-pink-500/15 text-pink-300 border-pink-500/25',
  outros:   'bg-zinc-700/50 text-zinc-300 border-zinc-600',
}

const CATS_BY_GENERO: Record<string, Produto['categoria'][]> = {
  M: ['camiseta', 'camisa', 'polo', 'regata', 'calca', 'bermuda', 'tenis', 'chinelo', 'cueca', 'meia', 'bone', 'acessorios', 'outros'],
  F: ['blusa', 'polo', 'regata', 'calca', 'bermuda', 'tenis', 'chinelo', 'meia', 'bone', 'acessorios', 'outros'],
  U: ['camiseta', 'polo', 'regata', 'calca', 'bermuda', 'tenis', 'chinelo', 'meia', 'bone', 'acessorios', 'outros'],
  I: ['camiseta', 'polo', 'regata', 'calca', 'bermuda', 'tenis', 'chinelo', 'cueca', 'meia', 'bone', 'acessorios', 'outros'],
  '': ['camiseta', 'blusa', 'camisa', 'polo', 'regata', 'calca', 'bermuda', 'tenis', 'chinelo', 'cueca', 'meia', 'bone', 'acessorios', 'outros'],
}

const INPUT = 'w-full bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20 [color-scheme:dark]'

/* ── Helpers ── */

function calcMargem(custo: number | null, venda: number | null) {
  if (!custo || !venda || custo === 0) return null
  return ((venda - custo) / custo * 100).toFixed(0)
}

function totalQtd(tamanhos: TamanhoQtd[]) {
  return tamanhos.reduce((s, t) => s + t.qtd, 0)
}

const EMPTY_TRIBUTOS = { ncm: '', cfop: '', icms: '', pis: '', cofins: '', cest: '' }

function toFormState(p?: Produto): FormState {
  if (!p) return { nome: '', marca: '', codigo_produto: '', cor: '', genero: '', categoria: '', manga: '', tamanhos: [], qtd_outros: '0', preco_custo: '', preco_venda: '', ...EMPTY_TRIBUTOS }
  return {
    nome: p.nome,
    marca: p.marca ?? '',
    codigo_produto: p.codigo_produto ?? '',
    cor: p.cor ?? '',
    genero: (p.genero as FormState['genero']) ?? '',
    categoria: p.categoria,
    manga: (p.manga ?? '') as FormState['manga'],
    tamanhos: p.categoria !== 'outros' ? (p.tamanhos ?? []) : [],
    qtd_outros: p.categoria === 'outros' ? String(p.tamanhos.reduce((s, t) => s + t.qtd, 0)) : '0',
    preco_custo: p.preco_custo != null ? String(p.preco_custo) : '',
    preco_venda: p.preco_venda != null ? String(p.preco_venda) : '',
    ncm: p.ncm ?? '',
    cfop: p.cfop ?? '',
    icms: p.icms ?? '',
    pis: p.pis ?? '',
    cofins: p.cofins ?? '',
    cest: p.cest ?? '',
  }
}

/* ── Photo helpers ── */

const SIZES_LIST = ['PLUS','EXTRA','XXGG','XGG','XXG','EGG','3XG','2XG','G3','G2','G1','GG','PP','XS','XL','XXL','XXXL','P','M','G','S','L','U','60','58','56','54','52','50','48','46','44','42','40','38','36','34','32']

function extractModeloLocal(nome: string): string {
  const upper = nome.toUpperCase().trim()
  for (const t of SIZES_LIST) {
    if (upper.endsWith(' ' + t)) return nome.slice(0, nome.length - t.length - 1).trim()
  }
  return nome
}

async function compressImageLocal(file: File): Promise<Blob> {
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

/* ── Sub-components ── */

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-zinc-300">{label}</label>
      {children}
    </div>
  )
}

/* ── Icons ── */

const IconX       = ({ size = 18 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
const IconCheck   = ({ size = 14 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 18 4 13"/></svg>
const IconBack    = () => <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
const IconCamera  = ({ size = 18 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
const IconScan    = ({ size = 13 }: { size?: number }) => <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="3" y1="12" x2="21" y2="12"/></svg>
const IconSpinner = () => <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="animate-spin"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>

/* ── Main component ── */

export default function EstoqueFormPage({
  user,
  produto,
  duplicarDe,
  scanParams,
  modo = 'dono',
}: {
  user: { id: string; email: string }
  produto?: Produto
  duplicarDe?: Produto
  scanParams?: Record<string, string | undefined>
  modo?: 'dono' | 'funcionaria'
}) {
  const router = useRouter()
  const supabase = createClient()
  // Modo funcionária: não pode mudar preço/custo de produto JÁ cadastrado
  const travarPreco = modo === 'funcionaria' && !!produto

  const hasScanParams = !!(scanParams?.nome || scanParams?.categoria || scanParams?.preco_venda)
  // Duplicando: pré-preenche com o original, mas salva como produto NOVO (produto fica undefined)
  const base = produto ?? duplicarDe
  const [form, setForm] = useState<FormState>(() =>
    hasScanParams ? applyParamsToForm(toFormState(base), scanParams!) : toFormState(base)
  )
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [formError, setFormError] = useState('')
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'loading' } | null>(null)
  const [activeTab, setActiveTab] = useState<'principal' | 'tributos'>('principal')
  const [marcasMap, setMarcasMap] = useState<Map<string, number>>(new Map())
  const [marcasTamanhos, setMarcasTamanhos] = useState<Map<string, string[]>>(new Map())  // extras por marca
  const [marcasConhecidas, setMarcasConhecidas] = useState<string[]>([])  // grafias canônicas (evita marca duplicada)
  const [fotoUrl, setFotoUrl] = useState<string | null>(null)
  const [fotoId, setFotoId] = useState<string | null>(null)
  const [fotoStoragePath, setFotoStoragePath] = useState<string | null>(null)
  const [photoLoading, setPhotoLoading] = useState(false)
  const [confirmUI, pedirConfirm] = useConfirm()
  /* Produto novo ainda não tem id: a foto capturada fica aqui e sobe ao salvar */
  const [pendingFoto, setPendingFoto] = useState<File | null>(null)
  /* Até 2 fotos de referência (detalhes/tecido) pra Muse montar a
     foto final: as escolhidas na tela e as já salvas na foto. */
  const [referenciasPendentes, setReferenciasPendentes] = useState<ReferenciaPendente[]>([])
  const [referenciasSalvas, setReferenciasSalvas] = useState<FotoReferencia[]>([])
  /* Detecção de duplicado: se o produto já existe no estoque, em vez de
     criar outro, some o tamanho novo no que já tem. */
  const [existente, setExistente] = useState<{ id: string; nome: string; tamanhos: TamanhoQtd[] } | null>(null)
  const [criarNovoMesmo, setCriarNovoMesmo] = useState(false)
  const photoInputRef   = useRef<HTMLInputElement>(null)
  const galleryInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    supabase.from('marcas').select('nome, markup, tamanhos').then(({ data }) => {
      if (data) {
        setMarcasMap(new Map(data.map(m => [m.nome.toLowerCase().trim(), m.markup])))
        setMarcasTamanhos(new Map(data.map(m => [m.nome.toLowerCase().trim(), (m.tamanhos as string[] | null) ?? []])))
      }
    })
    /* Marcas já existentes (registro + estoque) pra encaixar a grafia e não
       criar duplicata ("aramis" vs "Aramis"). */
    Promise.all([
      supabase.from('marcas').select('nome'),
      supabase.from('estoque').select('marca').eq('user_id', user.id).not('marca', 'is', null),
    ]).then(([r1, r2]) => {
      const nomes = [
        ...((r1.data ?? []).map(m => (m.nome as string))),
        ...((r2.data ?? []).map(m => (m.marca as string))),
      ].map(s => (s ?? '').trim()).filter(Boolean)
      setMarcasConhecidas([...new Set(nomes)])
    })
    if (hasScanParams) showToast('Etiqueta escaneada com sucesso!')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* Detecta se esse produto JÁ existe no estoque (só em cadastro novo).
     Casa por código de barras; senão por modelo + marca + cor. */
  useEffect(() => {
    if (produto || criarNovoMesmo) return
    const nome = form.nome.trim()
    const codigo = form.codigo_produto.trim()
    if (!nome && !codigo) { setExistente(null); return }

    const t = setTimeout(async () => {
      const { data: todos } = await supabase
        .from('estoque').select('id, nome, marca, cor, codigo_produto, tamanhos').eq('user_id', user.id)
      const lista = (todos ?? []) as { id: string; nome: string; marca: string | null; cor: string | null; codigo_produto: string | null; tamanhos: TamanhoQtd[] }[]

      let match: typeof lista[number] | undefined
      if (codigo) {
        match = lista.find(p => (p.codigo_produto ?? '').trim() === codigo)
      }
      if (!match && nome) {
        const modelo = extractModeloLocal(nome).toLowerCase()
        const marca = form.marca.trim().toLowerCase()
        const cor = form.cor.trim().toLowerCase()
        match = lista.find(p =>
          extractModeloLocal(p.nome).toLowerCase() === modelo &&
          (p.marca ?? '').toLowerCase() === marca &&
          (cor ? (p.cor ?? '').toLowerCase() === cor : true)
        )
      }
      setExistente(match ? { id: match.id, nome: match.nome, tamanhos: (match.tamanhos as TamanhoQtd[]) ?? [] } : null)
    }, 400)
    return () => clearTimeout(t)
  }, [form.nome, form.codigo_produto, form.marca, form.cor, produto, criarNovoMesmo]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!produto) return
    ;(async () => {
      const consulta = (colunas: string) => supabase
        .from('biblioteca_fotos')
        .select(colunas)
        .contains('estoque_ids', [produto.id])
        .limit(1)
      let { data, error } = await consulta('id, url, storage_path, fotos_referencia')
      if (erroSemColunaReferencias(error)) {
        ;({ data, error } = await consulta('id, url, storage_path'))
      }
      const foto = data?.[0] as unknown as {
        id: string; url: string; storage_path: string; fotos_referencia?: unknown
      } | undefined
      if (foto) {
        setFotoUrl(foto.url)
        setFotoId(foto.id)
        setFotoStoragePath(foto.storage_path)
        setReferenciasSalvas(parseReferencias(foto.fotos_referencia))
      }
    })()
  }, [produto?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  /* Sobe a foto pro storage e vincula ao produto (e às variações do modelo).
     Usado tanto na edição (produto já existe) quanto no cadastro novo
     (chamado depois de salvar, com o id recém-criado). */
  async function uploadFotoParaProduto(file: File, prodId: string, prodNome: string, prodMarca: string | null, prodCor: string | null) {
    const compressed = await compressImageLocal(file)
    const path = `${user.id}/${Date.now()}.jpg`

    if (fotoStoragePath) await supabase.storage.from('biblioteca').remove([fotoStoragePath])

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from('biblioteca').upload(path, compressed, { contentType: 'image/jpeg' })
    if (uploadError) throw new Error(uploadError.message)

    const { data: { publicUrl } } = supabase.storage.from('biblioteca').getPublicUrl(uploadData.path)

    /* Fotos extras escolhidas na tela sobem junto; as já salvas da
       mesma peça continuam valendo (a nova ganha do mesmo papel). */
    const novasReferencias = await subirReferencias(
      supabase, user.id, referenciasPendentes, compressImageLocal,
    )
    const { finais: referencias, substituidas } = mesclarReferencias(referenciasSalvas, novasReferencias)

    const modelo = extractModeloLocal(prodNome)
    /* Vincula só às variações do MESMO modelo + MESMA marca + MESMA cor —
       só os tamanhos variam entre elas. Sem isso:
       - a foto da "camiseta basica" da Tommy vazava pra da Aramis (mesmo nome)
       - a foto da Aramis preta vazava pra Aramis branca (mesmo código, cor diferente).
       Marca/cor vazias casam só com vazias. */
    const marcaAlvo = (prodMarca ?? '').toLowerCase().trim()
    const corAlvo = (prodCor ?? '').toLowerCase().trim()
    const { data: allEstoque } = await supabase.from('estoque').select('id, nome, marca, cor').eq('user_id', user.id)
    const variantIds = (allEstoque ?? [])
      .filter(v =>
        extractModeloLocal(v.nome).toLowerCase() === modelo.toLowerCase() &&
        (v.marca ?? '').toLowerCase().trim() === marcaAlvo &&
        (v.cor ?? '').toLowerCase().trim() === corAlvo
      )
      .map(v => v.id)
    if (!variantIds.includes(prodId)) variantIds.push(prodId)

    /* Foto nova/trocada nasce aguardando melhoria da Muse, com a
       original guardada. Sem a migration no banco (preview compartilha
       produção), cai pro salvamento antigo sem quebrar. */
    const melhoria = { status_foto: 'pendente', url_original: publicUrl, storage_path_original: path, melhorada_em: null }
    let referenciasGuardadas = true
    if (fotoId) {
      let { error } = await supabase.from('biblioteca_fotos')
        .update({ url: publicUrl, storage_path: path, estoque_ids: variantIds, ...melhoria, fotos_referencia: referencias }).eq('id', fotoId)
      if (erroSemColunaReferencias(error)) {
        referenciasGuardadas = false
        await removerArquivosReferencia(supabase, novasReferencias)
        const retry = await supabase.from('biblioteca_fotos')
          .update({ url: publicUrl, storage_path: path, estoque_ids: variantIds, ...melhoria }).eq('id', fotoId)
        error = retry.error
      }
      if (error) {
        const retry = await supabase.from('biblioteca_fotos')
          .update({ url: publicUrl, storage_path: path, estoque_ids: variantIds }).eq('id', fotoId)
        error = retry.error
      }
      if (error) throw new Error(error.message)
    } else {
      const base = { user_id: user.id, url: publicUrl, storage_path: path, modelo, marca: prodMarca, estoque_ids: variantIds }
      let { data: newFoto, error } = await supabase.from('biblioteca_fotos')
        .insert({ ...base, ...melhoria, fotos_referencia: referencias }).select('id').maybeSingle()
      if (erroSemColunaReferencias(error)) {
        referenciasGuardadas = false
        await removerArquivosReferencia(supabase, novasReferencias)
        const retry = await supabase.from('biblioteca_fotos')
          .insert({ ...base, ...melhoria }).select('id').maybeSingle()
        newFoto = retry.data; error = retry.error
      }
      if (error) {
        const retry = await supabase.from('biblioteca_fotos').insert(base).select('id').maybeSingle()
        newFoto = retry.data; error = retry.error
      }
      if (error) throw new Error(error.message)
      if (newFoto) setFotoId(newFoto.id)
    }
    if (referenciasGuardadas) {
      await removerArquivosReferencia(supabase, substituidas)
      setReferenciasSalvas(referencias)
    }
    referenciasPendentes.forEach(r => URL.revokeObjectURL(r.preview))
    setReferenciasPendentes([])
    setFotoUrl(publicUrl)
    setFotoStoragePath(path)
    return { n: variantIds.length, referencias: referenciasGuardadas ? referencias.length : 0, referenciasGuardadas }
  }

  /* Foto extra escolhida com a principal já salva: sobe na hora, liga
     à mesma foto e devolve pra fila de melhoria da Muse (se já tinha
     sido melhorada, refaz com a referência nova). Sem foto principal
     ainda, fica aguardando e sobe junto com ela. */
  async function handleReferenciasChange(novas: ReferenciaPendente[]) {
    const adicionou = novas.some(n => !referenciasPendentes.some(a => a.papel === n.papel && a.file === n.file))
    setReferenciasPendentes(novas)
    if (!adicionou || !produto || !fotoId) return
    setPhotoLoading(true)
    try {
      const subidas = await subirReferencias(supabase, user.id, novas, compressImageLocal)
      const { finais, substituidas } = mesclarReferencias(referenciasSalvas, subidas)
      const { error } = await supabase.from('biblioteca_fotos')
        .update({ fotos_referencia: finais, status_foto: 'pendente', melhorada_em: null })
        .eq('id', fotoId)
      if (erroSemColunaReferencias(error)) {
        await removerArquivosReferencia(supabase, subidas)
        novas.forEach(r => URL.revokeObjectURL(r.preview))
        setReferenciasPendentes([])
        showToast('Fotos de referência ainda não estão ativadas no banco.', 'error')
        setPhotoLoading(false)
        return
      }
      if (error) throw new Error(error.message)
      await removerArquivosReferencia(supabase, substituidas)
      setReferenciasSalvas(finais)
      novas.forEach(r => URL.revokeObjectURL(r.preview))
      setReferenciasPendentes([])
      showToast('Referência salva — foto na fila de melhoria da Muse 📸')
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Erro ao salvar foto de referência', 'error')
    }
    setPhotoLoading(false)
  }

  async function removerReferenciaSalva(papel: PapelReferencia) {
    const alvo = referenciasSalvas.find(r => r.papel === papel)
    if (!alvo) return
    if (fotoId) {
      const restantes = referenciasSalvas.filter(r => r.papel !== papel)
      const { error } = await supabase.from('biblioteca_fotos')
        .update({ fotos_referencia: restantes }).eq('id', fotoId)
      if (error) { showToast(error.message, 'error'); return }
    }
    await removerArquivosReferencia(supabase, [alvo])
    setReferenciasSalvas(rs => rs.filter(r => r.papel !== papel))
    showToast('Foto de referência removida')
  }

  async function handlePhotoUpload(file: File) {
    /* Produto novo: guarda a foto e mostra preview; sobe ao salvar */
    if (!produto) {
      setPendingFoto(file)
      setFotoUrl(URL.createObjectURL(file))
      showToast('Foto pronta — será salva junto com o produto 📸')
      return
    }
    setPhotoLoading(true)
    try {
      const r = await uploadFotoParaProduto(file, produto.id, produto.nome, produto.marca, produto.cor ?? null)
      if (!r.referenciasGuardadas && referenciasPendentes.length > 0) {
        showToast('Foto salva, mas as fotos de referência ainda não estão ativadas no banco.', 'error')
      } else {
        showToast(r.referencias > 0
          ? `Foto + ${r.referencias} referência(s) vinculadas a ${r.n} produto(s)!`
          : `Foto vinculada a ${r.n} produto(s)!`)
      }
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Erro ao salvar foto', 'error')
    }
    setPhotoLoading(false)
  }

  /* Remove a foto DESTE produto. Se ele era o único vinculado, apaga a
     foto de vez (storage + registro); senão só desvincula este produto,
     preservando a foto pras outras variações. Limpa o estado pra que um
     próximo upload crie uma foto nova em vez de sobrescrever a antiga. */
  async function removerFoto() {
    /* Produto novo (foto ainda não salva): só descarta o preview */
    if (!produto || !fotoId) {
      setPendingFoto(null)
      setFotoUrl(null)
      referenciasPendentes.forEach(r => URL.revokeObjectURL(r.preview))
      setReferenciasPendentes([])
      setReferenciasSalvas([])
      return
    }
    pedirConfirm('Remover a foto deste produto?', async () => {
      setPhotoLoading(true)
      try {
        const consulta = (colunas: string) => supabase
          .from('biblioteca_fotos').select(colunas).eq('id', fotoId).maybeSingle()
        let { data: f, error: erroLeitura } = await consulta(
          'estoque_ids, storage_path, storage_path_original, fotos_referencia',
        )
        if (erroSemColunaReferencias(erroLeitura) || (erroLeitura && /storage_path_original/.test(erroLeitura.message))) {
          ;({ data: f } = await consulta('estoque_ids, storage_path'))
        }
        const foto = f as unknown as {
          estoque_ids?: string[]; storage_path?: string
          storage_path_original?: string | null; fotos_referencia?: unknown
        } | null
        const restantes = (foto?.estoque_ids ?? []).filter(id => id !== produto.id)
        if (restantes.length === 0) {
          const paths = [
            foto?.storage_path,
            foto?.storage_path_original,
            ...parseReferencias(foto?.fotos_referencia).map(r => r.storage_path),
          ].filter((path): path is string => !!path)
          if (paths.length > 0) await supabase.storage.from('biblioteca').remove([...new Set(paths)])
          await supabase.from('biblioteca_fotos').delete().eq('id', fotoId)
        } else {
          await supabase.from('biblioteca_fotos').update({ estoque_ids: restantes }).eq('id', fotoId)
        }
        setFotoUrl(null); setFotoId(null); setFotoStoragePath(null); setPendingFoto(null)
        referenciasPendentes.forEach(r => URL.revokeObjectURL(r.preview))
        setReferenciasPendentes([]); setReferenciasSalvas([])
        showToast('Foto removida')
      } catch (e: unknown) {
        showToast(e instanceof Error ? e.message : 'Erro ao remover foto', 'error')
      }
      setPhotoLoading(false)
    }, { titulo: 'Remover foto', confirmar: 'Remover', perigo: true })
  }

  function calcCusto(marca: string, venda: string): string {
    const markup = marcasMap.get(marca.toLowerCase().trim())
    const vendaNum = parseFloat(venda)
    if (!markup || markup <= 0 || !venda || isNaN(vendaNum)) return ''
    return String(parseFloat((vendaNum / markup).toFixed(2)))
  }

  // Grade = padrão da categoria (Aramis) + extras aprendidos/adicionados na marca
  const extrasMarca = marcasTamanhos.get(form.marca.trim().toLowerCase()) ?? []
  const sizeOptions = form.categoria
    ? [
        ...(SIZE_OPTIONS[form.categoria as Produto['categoria']] ?? []),
        ...extrasMarca.filter(t => !(SIZE_OPTIONS[form.categoria as Produto['categoria']] ?? []).includes(t)),
      ]
    : []

  /* ── Helpers ── */

  function showToast(msg: string, type: 'success' | 'error' | 'loading' = 'success') {
    setToast({ msg, type })
    if (type !== 'loading') setTimeout(() => setToast(null), 4000)
  }


  function toggleTamanho(tamanho: string) {
    setForm(f => {
      const exists = f.tamanhos.find(t => t.tamanho === tamanho)
      return {
        ...f,
        tamanhos: exists
          ? f.tamanhos.filter(t => t.tamanho !== tamanho)
          : [...f.tamanhos, { tamanho, qtd: 1 }],
      }
    })
  }

  /* "+" tamanho: adiciona um tamanho fora do padrão e o salva na GRADE DA MARCA
     (pra aparecer sozinho nas próximas peças dessa marca). */
  async function adicionarTamanhoCustom() {
    const raw = window.prompt('Novo tamanho pra essa marca (ex.: 2XG, EGG, 3XG):')
    const size = (raw ?? '').trim().toUpperCase()
    if (!size) return
    if (!form.tamanhos.find(t => t.tamanho === size)) toggleTamanho(size)

    const marca = form.marca.trim()
    if (!marca) { showToast('Informe a marca pra salvar esse tamanho nela.', 'error'); return }
    const key = marca.toLowerCase()
    const atuais = marcasTamanhos.get(key) ?? []
    const defaults = SIZE_OPTIONS[form.categoria as Produto['categoria']] ?? []
    if (atuais.includes(size) || defaults.includes(size)) return
    setMarcasTamanhos(m => new Map(m).set(key, [...atuais, size]))
    try {
      const { data: mrow } = await supabase.from('marcas').select('id, tamanhos').ilike('nome', marca).maybeSingle()
      if (mrow) {
        const merged = Array.from(new Set([...((mrow.tamanhos as string[] | null) ?? []), size]))
        await supabase.from('marcas').update({ tamanhos: merged }).eq('id', mrow.id)
      }
    } catch { /* mantém em memória mesmo se falhar */ }
  }

  function setTamanhoQtd(tamanho: string, qtd: number) {
    setForm(f => ({
      ...f,
      tamanhos: f.tamanhos.map(t => t.tamanho === tamanho ? { ...t, qtd: Math.max(0, qtd) } : t),
    }))
  }

  function handleCategoriaChange(cat: Produto['categoria'] | '') {
    setForm(f => ({ ...f, categoria: cat, manga: '', tamanhos: [], qtd_outros: '0' }))
  }


  async function handleScanImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setScanning(true)
    try {
      const base64 = await resizeToBase64(file)
      const res = await fetch('/api/scan-label', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: base64, mediaType: 'image/jpeg' }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setForm(f => applyParamsToForm(f, {
        nome:           data.nome           ?? undefined,
        marca:          data.marca          ?? undefined,
        categoria:      data.categoria      ?? undefined,
        tamanho:        data.tamanho        ?? undefined,
        preco_venda:    data.preco_venda    != null ? String(data.preco_venda) : undefined,
        preco_custo:    data.preco_custo    != null ? String(data.preco_custo) : undefined,
        codigo_produto: data.codigo_produto ?? undefined,
        cor:            data.cor            ?? undefined,
      }))
      showToast('Etiqueta escaneada com sucesso!')
    } catch {
      showToast('Erro ao escanear etiqueta', 'error')
    } finally {
      setScanning(false)
    }
  }

  async function resizeToBase64(file: File): Promise<string> {
    const MAX = 1600
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas indisponível')

    if (typeof createImageBitmap !== 'undefined') {
      // createImageBitmap: decodifica sem copiar o arquivo para memória como string.
      // Suporta HEIC no iOS 15+ e é mais confiável que Image+FileReader.
      const bitmap = await createImageBitmap(file)
      let { width, height } = bitmap
      if (width > MAX || height > MAX) {
        if (width >= height) { height = Math.round(height * MAX / width); width = MAX }
        else                 { width = Math.round(width * MAX / height); height = MAX }
      }
      canvas.width = width
      canvas.height = height
      ctx.drawImage(bitmap, 0, 0, width, height)
      bitmap.close()
    } else {
      // Fallback para iOS 14 e anteriores: createObjectURL evita duplicar o
      // arquivo em memória (ao contrário de FileReader.readAsDataURL).
      await new Promise<void>((resolve, reject) => {
        const url = URL.createObjectURL(file)
        const img = new Image()
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Falha ao carregar imagem')) }
        img.onload = () => {
          let { width, height } = img
          if (width > MAX || height > MAX) {
            if (width >= height) { height = Math.round(height * MAX / width); width = MAX }
            else                 { width = Math.round(width * MAX / height); height = MAX }
          }
          canvas.width = width
          canvas.height = height
          ctx.drawImage(img, 0, 0, width, height)
          URL.revokeObjectURL(url)
          resolve()
        }
        img.src = url
      })
    }

    const result = canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
    if (!result) throw new Error('Conversão falhou')
    return result
  }

  async function handleSave() {
    if (!form.nome.trim()) { setFormError('Nome é obrigatório.'); return }
    if (!produto && !pendingFoto && referenciasPendentes.length > 0) {
      setFormError('As fotos de referência acompanham a foto principal — adicione a foto principal do produto.')
      return
    }
    if (!form.categoria)   { setFormError('Selecione uma categoria.'); return }
    setSaving(true); setFormError('')

    const tamanhosFinal: TamanhoQtd[] = form.categoria === 'outros'
      ? [{ tamanho: 'UN', qtd: Number(form.qtd_outros) || 0 }]
      : form.tamanhos

    /* Encaixa a marca na grafia já existente (ignora maiúscula/espaço) */
    const marcaTrim = form.marca.trim()
    const marcaFinal = marcaTrim
      ? (marcasConhecidas.find(m => m.toLowerCase() === marcaTrim.toLowerCase()) ?? marcaTrim)
      : null

    const payload = {
      nome: form.nome.trim(),
      marca: marcaFinal,
      codigo_produto: form.codigo_produto.trim() || null,
      cor: form.cor.trim() || null,
      genero: form.genero || null,
      categoria: form.categoria,
      manga: form.categoria === 'camisa' ? (form.manga || null) : null,
      tamanhos: tamanhosFinal,
      preco_custo: form.preco_custo ? Number(form.preco_custo) : null,
      preco_venda: form.preco_venda ? Number(form.preco_venda) : null,
      ncm: form.ncm.trim() || null,
      cfop: form.cfop.trim() || null,
      icms: form.icms.trim() || null,
      pis: form.pis.trim() || null,
      cofins: form.cofins.trim() || null,
      cest: form.cest.trim() || null,
    }

    let prodId = produto?.id ?? null
    let alvoNome = payload.nome

    if (produto) {
      const updProduto: Record<string, unknown> = { ...payload }
      if (travarPreco) { delete updProduto.preco_venda; delete updProduto.preco_custo }  // modo funcionária: preço intacto
      const { error } = await supabase.from('estoque').update(updProduto).eq('id', produto.id)
      if (error) { setFormError(error.message); setSaving(false); return }
    } else if (existente && !criarNovoMesmo) {
      /* Produto já existe: soma os tamanhos deste cadastro no que já tem
         (não duplica — só deixa o tamanho disponível). */
      const merge: TamanhoQtd[] = (existente.tamanhos ?? []).map(t => ({ ...t }))
      for (const nova of tamanhosFinal) {
        const ix = merge.findIndex(m => String(m.tamanho).toLowerCase() === String(nova.tamanho).toLowerCase())
        if (ix >= 0) merge[ix].qtd = (Number(merge[ix].qtd) || 0) + (Number(nova.qtd) || 0)
        else merge.push({ ...nova })
      }
      /* atualiza tamanhos; preenche preço se o existente estiver sem.
         No modo funcionária não mexe no preço/custo do produto existente. */
      const upd: Record<string, unknown> = { tamanhos: merge }
      if (modo !== 'funcionaria') {
        if (payload.preco_venda != null) upd.preco_venda = payload.preco_venda
        if (payload.preco_custo != null) upd.preco_custo = payload.preco_custo
      }
      const { error } = await supabase.from('estoque').update(upd).eq('id', existente.id)
      if (error) { setFormError(error.message); setSaving(false); return }
      prodId = existente.id
      alvoNome = existente.nome
    } else {
      const { data: novo, error } = await supabase.from('estoque')
        .insert({ ...payload, user_id: user.id }).select('id').single()
      if (error) { setFormError(error.message); setSaving(false); return }
      prodId = novo?.id ?? null
    }

    /* Sobe a foto capturada no cadastro novo, já com o id do produto */
    if (pendingFoto && prodId) {
      try {
        const r = await uploadFotoParaProduto(pendingFoto, prodId, alvoNome, payload.marca, payload.cor ?? null)
        if (!r.referenciasGuardadas && referenciasPendentes.length > 0) {
          setFormError('Produto e foto salvos, mas as fotos de referência ainda não estão ativadas no banco.')
          setSaving(false)
          return
        }
      } catch (e) {
        /* produto já foi salvo — mostra o erro da foto em vez de sumir com ele */
        setFormError(`Produto salvo, mas a foto falhou: ${e instanceof Error ? e.message : 'erro'}`)
        setSaving(false)
        return
      }
    }

    router.push('/estoque')
  }

  /* ── Render ── */

  return (
    <div className="min-h-screen bg-[#09090b] text-white">
      {confirmUI}
      <main className="max-w-lg mx-auto px-6 py-8">

        {/* Back + title */}
        <div className="flex items-center gap-3 mb-8">
          <Link href="/estoque" className="p-2 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition">
            <IconBack />
          </Link>
          <div>
            <h1 className="text-xl font-bold">{produto ? 'Editar Produto' : duplicarDe ? 'Duplicar Produto' : 'Novo Produto'}</h1>
            <p className="text-zinc-500 text-sm mt-0.5">{produto ? produto.nome : duplicarDe ? `Cópia de ${duplicarDe.nome} — altere o que mudar (ex.: cor)` : 'Preencha os dados do produto'}</p>
          </div>
        </div>

        {/* Toast */}
        {toast && (
          <div className={`mb-5 flex items-center gap-2 text-sm rounded-lg px-4 py-2.5 border ${
            toast.type === 'success' ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
            : toast.type === 'loading' ? 'text-[#E0B36A] bg-[#C79A54]/10 border-[#C79A54]/20'
            : 'text-red-400 bg-red-500/10 border-red-500/20'
          }`}>
            {toast.type === 'success' ? <IconCheck size={15}/> : toast.type === 'loading' ? <IconSpinner /> : <IconX size={15}/>}
            {toast.msg}
          </div>
        )}

        <div className="flex flex-col gap-5">

          {/* Scan */}
          <div>
            <input
              id="scan-input"
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleScanImage}
            />
            <label
              htmlFor="scan-input"
              className="w-full flex items-center gap-3 border border-dashed border-zinc-700 hover:border-[#C79A54]/60 bg-zinc-800/30 hover:bg-[#C79A54]/5 rounded-xl px-4 py-4 transition group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-lg bg-zinc-800 group-hover:bg-[#C79A54]/10 border border-zinc-700 group-hover:border-[#C79A54]/30 flex items-center justify-center shrink-0 transition">
                <IconCamera />
              </div>
              <div className="text-left">
                <p className="text-sm font-medium text-zinc-300 group-hover:text-white transition">Escanear etiqueta com IA</p>
                <p className="text-xs text-zinc-600 mt-0.5">Tire uma foto ou envie uma imagem para preencher o formulário</p>
              </div>
              <div className="ml-auto shrink-0">
                <span className="text-xs text-[#C79A54] font-semibold px-2 py-1 bg-[#C79A54]/10 border border-[#C79A54]/20 rounded-md">IA</span>
              </div>
            </label>
          </div>

          {/* Foto do produto */}
          <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-zinc-300">Foto do produto</label>
                {fotoUrl && <span className="text-xs text-zinc-600">{produto ? 'Salva na Biblioteca' : pendingFoto ? 'Salva ao cadastrar' : ''}</span>}
              </div>

              <input ref={photoInputRef} type="file" accept="image/*" capture="environment" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) handlePhotoUpload(f); e.target.value = '' }} />
              <input ref={galleryInputRef} type="file" accept="image/*" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) handlePhotoUpload(f); e.target.value = '' }} />

              {fotoUrl ? (
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fotoUrl} alt={form.nome || 'produto'} className="w-full max-h-56 object-cover rounded-2xl bg-zinc-800" />
                  {photoLoading && (
                    <div className="absolute inset-0 bg-black/60 rounded-2xl flex items-center justify-center">
                      <div className="flex items-center gap-2 text-white text-sm"><IconSpinner /> Salvando...</div>
                    </div>
                  )}
                  <div className="absolute bottom-2.5 right-2.5 flex gap-1.5">
                    <button type="button" onClick={() => photoInputRef.current?.click()} className="bg-black/70 text-white text-xs font-medium px-2.5 py-1.5 rounded-lg backdrop-blur-sm cursor-pointer hover:bg-black/90 transition">Câmera</button>
                    <button type="button" onClick={() => galleryInputRef.current?.click()} className="bg-black/70 text-white text-xs font-medium px-2.5 py-1.5 rounded-lg backdrop-blur-sm cursor-pointer hover:bg-black/90 transition">Galeria</button>
                    <button type="button" onClick={removerFoto} disabled={photoLoading} className="bg-red-600/80 text-white text-xs font-medium px-2.5 py-1.5 rounded-lg backdrop-blur-sm cursor-pointer hover:bg-red-600 transition disabled:opacity-50">Remover</button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-3">
                  <button type="button" onClick={() => photoInputRef.current?.click()} disabled={photoLoading}
                    className="flex-1 flex flex-col items-center justify-center gap-2 py-7 bg-zinc-800/50 border-2 border-dashed border-zinc-700 hover:border-[#C79A54]/50 rounded-2xl transition cursor-pointer text-zinc-500 hover:text-zinc-300 disabled:opacity-40">
                    <IconCamera size={26} />
                    <span className="text-xs font-medium">Câmera</span>
                  </button>
                  <button type="button" onClick={() => galleryInputRef.current?.click()} disabled={photoLoading}
                    className="flex-1 flex flex-col items-center justify-center gap-2 py-7 bg-zinc-800/50 border-2 border-dashed border-zinc-700 hover:border-[#C79A54]/50 rounded-2xl transition cursor-pointer text-zinc-500 hover:text-zinc-300 disabled:opacity-40">
                    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>
                    </svg>
                    <span className="text-xs font-medium">Galeria</span>
                  </button>
                </div>
              )}
              {!fotoUrl && <p className="text-xs text-zinc-600 text-center">Vinculada automaticamente a todas as variações do modelo</p>}
              <FotosReferenciaPicker
                pendentes={referenciasPendentes}
                salvas={referenciasSalvas}
                onChange={handleReferenciasChange}
                onRemoverSalva={removerReferenciaSalva}
                disabled={photoLoading}
              />
            </div>

          {/* Produto já existe no estoque → some o tamanho em vez de duplicar */}
          {!produto && existente && !criarNovoMesmo && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 flex flex-col gap-2">
              <div className="flex items-start gap-2">
                <span className="text-lg">🔁</span>
                <div className="text-sm text-amber-200/90">
                  <span className="font-semibold">Esse produto já está no estoque.</span> Em vez de duplicar, vou <span className="font-semibold">adicionar o tamanho</span> que você está cadastrando nele.
                  {existente.tamanhos.length > 0 && (
                    <div className="mt-1 text-xs text-amber-200/70">
                      Hoje tem: {existente.tamanhos.map(t => `${t.tamanho}(${t.qtd})`).join('  ')}
                    </div>
                  )}
                </div>
              </div>
              <button type="button" onClick={() => setCriarNovoMesmo(true)}
                className="self-start text-xs text-zinc-400 hover:text-zinc-200 underline cursor-pointer">
                É outro produto — criar separado
              </button>
            </div>
          )}
          {!produto && criarNovoMesmo && (
            <button type="button" onClick={() => setCriarNovoMesmo(false)}
              className="text-xs text-amber-400 hover:text-amber-300 underline cursor-pointer self-start">
              ↩ Voltar a juntar no produto existente
            </button>
          )}

          {/* Tabs */}
          <div className="flex gap-1 p-1 bg-zinc-800/60 border border-zinc-700/60 rounded-xl">
            {(['principal', 'tributos'] as const).map(tab => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex-1 text-sm font-medium py-2 rounded-lg transition cursor-pointer ${
                  activeTab === tab
                    ? 'bg-zinc-700 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab === 'principal' ? 'Principal' : 'Tributos'}
              </button>
            ))}
          </div>

          {/* ── Tab: Principal ── */}
          {activeTab === 'principal' && (
            <>
              {/* Nome + Marca */}
              <div className="grid grid-cols-2 gap-4">
                <Field label="Nome *">
                  <input type="text" value={form.nome} onChange={e => setForm(f => ({...f, nome: e.target.value}))} placeholder="Nome do produto" className={INPUT} />
                </Field>
                <Field label="Marca">
                  <input type="text" value={form.marca} onChange={e => setForm(f => {
                    const custo = calcCusto(e.target.value, f.preco_venda)
                    return { ...f, marca: e.target.value, ...(custo && { preco_custo: custo }) }
                  })} placeholder="Nike, Adidas..." className={INPUT} />
                </Field>
              </div>

              {/* Código do produto + Cor */}
              <div className="grid grid-cols-2 gap-4">
                <Field label="Código do produto">
                  <input type="text" value={form.codigo_produto} onChange={e => setForm(f => ({...f, codigo_produto: e.target.value}))} placeholder="SKU, código interno..." className={INPUT} />
                </Field>
                <Field label="Cor">
                  <input type="text" value={form.cor} onChange={e => setForm(f => ({...f, cor: e.target.value}))} placeholder="Preto, Branco, Azul..." className={INPUT} />
                </Field>
              </div>

              {/* Gênero */}
              <Field label="Gênero">
                <div className="flex gap-2">
                  {([['M', 'Masculino'], ['F', 'Feminino'], ['U', 'Unissex'], ['I', 'Infantil']] as const).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setForm(f => {
                        const nextGenero = f.genero === val ? '' : val
                        const cats = CATS_BY_GENERO[nextGenero] ?? CATS_BY_GENERO['']
                        const catInvalida = f.categoria && !cats.includes(f.categoria as Produto['categoria'])
                        return {
                          ...f,
                          genero: nextGenero,
                          ...(catInvalida ? { categoria: '', manga: '', tamanhos: [], qtd_outros: '0' } : {}),
                        }
                      })}
                      className={`flex-1 py-2 rounded-lg text-xs font-medium border transition cursor-pointer ${
                        form.genero === val
                          ? val === 'M' ? 'bg-blue-500/20 border-blue-500/50 text-blue-300'
                          : val === 'F' ? 'bg-pink-500/20 border-pink-500/50 text-pink-300'
                          : val === 'I' ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                          : 'bg-zinc-600/40 border-zinc-500/50 text-zinc-200'
                          : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-600'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {form.genero && (
                  <p className="text-xs text-zinc-600 mt-1">
                    Mostrando categorias para {form.genero === 'M' ? 'masculino' : form.genero === 'F' ? 'feminino' : form.genero === 'U' ? 'unissex' : 'infantil'}
                  </p>
                )}
              </Field>

              {/* Categoria */}
              <Field label="Categoria *">
                <div className="grid grid-cols-3 gap-2">
                  {(CATS_BY_GENERO[form.genero] ?? CATS_BY_GENERO['']).map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleCategoriaChange(cat)}
                      className={`py-2.5 rounded-lg text-sm font-medium border transition cursor-pointer ${
                        form.categoria === cat
                          ? `${CAT_COLOR[cat]} border-current`
                          : 'border-zinc-700 bg-zinc-800/50 text-zinc-400 hover:border-zinc-500 hover:text-white'
                      }`}
                    >
                      {CAT_LABEL[cat]}
                    </button>
                  ))}
                </div>
              </Field>

              {/* Manga — apenas para camisa */}
              {form.categoria === 'camisa' && (
                <Field label="Manga">
                  <div className="flex gap-2">
                    {([['curta', 'M. Curta (MC)'], ['longa', 'M. Longa (ML)']] as const).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setForm(f => ({ ...f, manga: f.manga === val ? '' : val }))}
                        className={`flex-1 py-2 rounded-lg text-sm font-medium border transition cursor-pointer ${
                          form.manga === val
                            ? 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                            : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-600'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </Field>
              )}

              {/* Tamanhos */}
              {form.categoria && form.categoria !== 'outros' && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-zinc-300">Tamanhos disponíveis</label>
                    <span className="text-xs text-zinc-500">{form.tamanhos.length} selecionado{form.tamanhos.length !== 1 ? 's' : ''} · {totalQtd(form.tamanhos)} peças</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {sizeOptions.map(size => {
                      const item = form.tamanhos.find(t => t.tamanho === size)
                      return item ? (
                        <div key={size} className="flex items-center gap-1.5 pl-3 pr-1.5 py-1 border border-[#C79A54]/60 bg-[#C79A54]/10 rounded-lg">
                          <span className="text-sm font-semibold text-[#F0CC88]">{size}</span>
                          <input
                            type="number" min="0" value={item.qtd}
                            onChange={e => setTamanhoQtd(size, Number(e.target.value))}
                            onClick={e => e.stopPropagation()}
                            className="w-12 text-center bg-zinc-800 border border-zinc-600 rounded text-sm py-0.5 outline-none focus:border-[#C79A54] text-white"
                          />
                          <button onClick={() => toggleTamanho(size)} className="p-0.5 text-zinc-500 hover:text-red-400 transition cursor-pointer"><IconX size={13}/></button>
                        </div>
                      ) : (
                        <button key={size} onClick={() => toggleTamanho(size)} className="px-4 py-2 border border-zinc-700 bg-zinc-800/50 hover:border-zinc-500 hover:bg-zinc-800 text-zinc-400 hover:text-white rounded-lg text-sm transition cursor-pointer">
                          {size}
                        </button>
                      )
                    })}
                    <button
                      onClick={adicionarTamanhoCustom}
                      title="Adicionar um tamanho que essa marca usa (ex.: 2XG, EGG)"
                      className="px-3 py-2 border border-dashed border-zinc-600 hover:border-[#C79A54] text-zinc-500 hover:text-[#E0B36A] rounded-lg text-sm transition cursor-pointer"
                    >
                      + tamanho
                    </button>
                  </div>

                  {/* Tamanhos fora do padrão da categoria (ex: 'UN' vindo da
                      nota fiscal antiga). Sem isto a quantidade ficava presa:
                      aparecia na lista do estoque mas não dava pra editar. */}
                  {(() => {
                    const extras = form.tamanhos.filter(t => !sizeOptions.includes(t.tamanho))
                    if (extras.length === 0) return null
                    return (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 flex flex-col gap-2">
                        <p className="text-xs text-amber-200/80">
                          ⚠️ Quantidade sem tamanho definido (veio da nota fiscal). Ajuste ou remova, e selecione o tamanho certo acima.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {extras.map(t => (
                            <div key={t.tamanho} className="flex items-center gap-1.5 pl-3 pr-1.5 py-1 border border-amber-500/60 bg-amber-500/10 rounded-lg">
                              <span className="text-sm font-semibold text-amber-200">{t.tamanho === 'UN' ? 'sem tamanho' : t.tamanho}</span>
                              <input
                                type="number" min="0" value={t.qtd}
                                onChange={e => setTamanhoQtd(t.tamanho, Number(e.target.value))}
                                onClick={e => e.stopPropagation()}
                                className="w-12 text-center bg-zinc-800 border border-zinc-600 rounded text-sm py-0.5 outline-none focus:border-amber-400 text-white"
                              />
                              <button type="button" onClick={() => toggleTamanho(t.tamanho)} className="p-0.5 text-zinc-500 hover:text-red-400 transition cursor-pointer"><IconX size={13}/></button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })()}

                  <p className="text-xs text-zinc-600">Clique num tamanho para adicionar, depois defina a quantidade</p>
                </div>
              )}

              {/* Quantidade — outros */}
              {form.categoria === 'outros' && (
                <Field label="Quantidade em estoque">
                  <input type="number" min="0" value={form.qtd_outros} onChange={e => setForm(f => ({...f, qtd_outros: e.target.value}))} placeholder="0" className={INPUT} />
                </Field>
              )}

              {/* Preços */}
              <div className="grid grid-cols-2 gap-4">
                <Field label="Preço de Custo (R$)">
                  <input type="number" min="0" step="0.01" disabled={travarPreco} value={form.preco_custo} onChange={e => setForm(f => ({...f, preco_custo: e.target.value}))} placeholder="0,00" className={`${INPUT} ${travarPreco ? 'opacity-60 cursor-not-allowed' : ''}`} />
                </Field>
                <Field label="Preço de Venda (R$)">
                  <input type="number" min="0" step="0.01" disabled={travarPreco} value={form.preco_venda} onChange={e => setForm(f => {
                    const custo = calcCusto(f.marca, e.target.value)
                    return { ...f, preco_venda: e.target.value, ...(custo && { preco_custo: custo }) }
                  })} placeholder="0,00" className={`${INPUT} ${travarPreco ? 'opacity-60 cursor-not-allowed' : ''}`} />
                </Field>
              </div>
              {travarPreco && (
                <p className="text-xs text-amber-500/80">🔒 Preço bloqueado no modo funcionária — só o dono altera o preço de um produto já cadastrado.</p>
              )}

              {/* Margem preview */}
              {form.preco_custo && form.preco_venda && (
                <div className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800/50 border border-zinc-700 rounded-lg text-sm">
                  <span className="text-zinc-400">Margem de lucro:</span>
                  <span className={`font-semibold ${
                    Number(calcMargem(Number(form.preco_custo), Number(form.preco_venda))) >= 50 ? 'text-emerald-400' :
                    Number(calcMargem(Number(form.preco_custo), Number(form.preco_venda))) >= 20 ? 'text-amber-400' : 'text-red-400'
                  }`}>
                    {calcMargem(Number(form.preco_custo), Number(form.preco_venda))}%
                  </span>
                </div>
              )}
            </>
          )}

          {/* ── Tab: Tributos ── */}
          {activeTab === 'tributos' && (
            <>
              <div className="grid grid-cols-2 gap-4">
                <Field label="NCM">
                  <input type="text" value={form.ncm} onChange={e => setForm(f => ({...f, ncm: e.target.value}))} placeholder="00000000" maxLength={8} className={INPUT} />
                </Field>
                <Field label="CFOP">
                  <input type="text" value={form.cfop} onChange={e => setForm(f => ({...f, cfop: e.target.value}))} placeholder="0000" maxLength={4} className={INPUT} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Field label="ICMS">
                  <input type="text" value={form.icms} onChange={e => setForm(f => ({...f, icms: e.target.value}))} placeholder="CST / alíquota" className={INPUT} />
                </Field>
                <Field label="CEST">
                  <input type="text" value={form.cest} onChange={e => setForm(f => ({...f, cest: e.target.value}))} placeholder="0000000" maxLength={7} className={INPUT} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Field label="PIS">
                  <input type="text" value={form.pis} onChange={e => setForm(f => ({...f, pis: e.target.value}))} placeholder="CST / alíquota" className={INPUT} />
                </Field>
                <Field label="COFINS">
                  <input type="text" value={form.cofins} onChange={e => setForm(f => ({...f, cofins: e.target.value}))} placeholder="CST / alíquota" className={INPUT} />
                </Field>
              </div>
            </>
          )}

          {formError && (
            <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-2.5">{formError}</p>
          )}

          {/* Actions */}
          <div className="flex gap-3 pt-2">
            <Link href="/estoque" className="flex-1 text-sm text-zinc-300 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-lg py-3 transition text-center">
              Cancelar
            </Link>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex-1 text-sm font-semibold bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:from-[#C79A54] hover:to-[#A67C3D] disabled:opacity-60 disabled:cursor-not-allowed rounded-lg py-3 transition cursor-pointer"
            >
              {saving ? 'Salvando...' : produto ? 'Salvar Alterações' : (existente && !criarNovoMesmo) ? 'Adicionar tamanho ao existente' : 'Adicionar Produto'}
            </button>
          </div>

        </div>
      </main>

      {scanning && <div className="fixed inset-0 z-[999] bg-[#09090b]/95 flex flex-col items-center justify-center gap-6">
        <div className="relative w-16 h-16">
          <div className="absolute inset-0 rounded-full border-4 border-zinc-800"/>
          <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-[#C79A54] animate-spin"/>
        </div>
        <div className="text-center">
          <p className="text-lg font-semibold text-white">Analisando etiqueta com IA...</p>
          <p className="text-sm text-zinc-500 mt-1">Pode levar alguns segundos</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-600">
          <div className="w-5 h-5 rounded-md bg-gradient-to-br from-[#C79A54] to-[#A67C3D] flex items-center justify-center">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="8" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeDasharray="43 7" transform="rotate(-46 12 12)"/>
            </svg>
          </div>
          Claude Vision
        </div>
      </div>}
    </div>
  )
}
