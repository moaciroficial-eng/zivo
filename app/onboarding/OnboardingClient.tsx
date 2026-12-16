'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import MetaEmbeddedSignup from '@/app/configuracoes/loja/MetaEmbeddedSignup'
import {
  PASSOS_ONBOARDING,
  PLANOS_ENTRADA,
  PROGRESSO_INICIAL,
  ROTULO_PASSO,
  TRIAL_DIAS,
  checklistFinal,
  concluirPasso,
  diasRestantesTrial,
  estadoWhatsapp,
  normalizarProgresso,
  percentualProgresso,
  podeGravarPlano,
  progressoParaLinha,
  pularPasso,
  tudoPronto,
  validarLoja,
  validarPix,
  type PassoOnboarding,
  type PlanoEntradaId,
  type ProgressoOnboarding,
} from '@/lib/onboarding'

export interface OnboardingInicial {
  userId: string
  /** Preview com banco de produção: demonstração, NADA é salvo. */
  demo: boolean
  progressoServidor: ProgressoOnboarding | null
  /** false enquanto a migration do progresso não entra em produção. */
  progressoDisponivel: boolean
  planoSugerido: PlanoEntradaId | null
  assinatura: { plano: string | null; status: string; trialAte: string | null } | null
  loja: { nome: string; cidade: string; endereco: string; horario: string; whatsappDono: string }
  totalProdutos: number
  whatsapp: { provider: string | null; temPhoneNumberId: boolean; temToken: boolean; embeddedDisponivel: boolean }
  pix: { chave: string; recebedor: string; tipo: string; ativo: boolean; disponivel: boolean }
}

const INPUT =
  'w-full bg-zinc-800 border border-zinc-700 text-white placeholder-zinc-500 rounded-lg px-4 py-2.5 text-sm outline-none transition focus:border-[#C79A54] focus:ring-2 focus:ring-[#C79A54]/20'
const BOTAO_PRINCIPAL =
  'w-full bg-gradient-to-r from-[#C79A54] to-[#A67C3D] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed text-[#16151A] font-semibold rounded-lg py-3 text-sm transition cursor-pointer'
const BOTAO_SECUNDARIO =
  'w-full py-3 text-sm text-zinc-300 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded-lg transition cursor-pointer disabled:opacity-50'

export default function OnboardingClient({ inicial }: { inicial: OnboardingInicial }) {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const chaveLocal = inicial.demo
    ? 'terny-onboarding-demo'
    : `terny-onboarding-${inicial.userId}`

  const [progresso, setProgresso] = useState<ProgressoOnboarding>(
    inicial.progressoServidor ?? {
      ...PROGRESSO_INICIAL,
      planoEscolhido: inicial.planoSugerido,
    },
  )
  const [carregouLocal, setCarregouLocal] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [progressoSoNoAparelho, setProgressoSoNoAparelho] = useState(
    !inicial.demo && !inicial.progressoDisponivel,
  )

  const [plano, setPlano] = useState<PlanoEntradaId>(
    inicial.progressoServidor?.planoEscolhido ?? inicial.planoSugerido ?? 'essencial',
  )
  const [nomeLoja, setNomeLoja] = useState(inicial.loja.nome)
  const [cidade, setCidade] = useState(
    inicial.progressoServidor?.dados.cidade ?? inicial.loja.cidade,
  )
  const [endereco, setEndereco] = useState(inicial.loja.endereco)
  const [horario, setHorario] = useState(inicial.loja.horario || 'Seg–Sex: 9h às 18h | Sáb: 9h às 13h')
  const [whatsappDono, setWhatsappDono] = useState(inicial.loja.whatsappDono)
  const [totalProdutos, setTotalProdutos] = useState(inicial.totalProdutos)
  const [whatsConectado, setWhatsConectado] = useState(
    inicial.whatsapp.provider === 'meta' && inicial.whatsapp.temPhoneNumberId && inicial.whatsapp.temToken,
  )
  const [pixTipo, setPixTipo] = useState(inicial.pix.tipo || 'cnpj')
  const [pixChave, setPixChave] = useState(inicial.pix.chave)
  const [pixRecebedor, setPixRecebedor] = useState(inicial.pix.recebedor)
  const [pixAtivo, setPixAtivo] = useState(inicial.pix.ativo && !!inicial.pix.chave)

  const passo = progresso.passoAtual
  const diasTrial = diasRestantesTrial(inicial.assinatura?.trialAte)
  const whats = estadoWhatsapp({
    provider: whatsConectado ? 'meta' : inicial.whatsapp.provider,
    temPhoneNumberId: whatsConectado || inicial.whatsapp.temPhoneNumberId,
    temToken: whatsConectado || inicial.whatsapp.temToken,
    conexaoAutomaticaDisponivel: inicial.whatsapp.embeddedDisponivel && !inicial.demo,
  })

  /* Retomada no aparelho: se o servidor ainda não guarda progresso
     (migration pendente) ou é demonstração, o passo onde parou volta
     do navegador. Com progresso no servidor, o servidor manda. */
  useEffect(() => {
    if (carregouLocal) return
    setCarregouLocal(true)
    if (inicial.progressoServidor && !inicial.demo) return
    try {
      const bruto = window.localStorage.getItem(chaveLocal)
      if (!bruto) return
      const salvo = normalizarProgresso(JSON.parse(bruto))
      if (salvo.concluidoEm && !inicial.demo) return
      setProgresso(salvo)
      if (salvo.planoEscolhido) setPlano(salvo.planoEscolhido)
      if (salvo.dados.cidade) setCidade(salvo.dados.cidade)
      if (salvo.dados.nomeLoja) setNomeLoja(salvo.dados.nomeLoja)
    } catch {
      /* progresso local ilegível: começa do início, sem travar */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function salvarProgresso(p: ProgressoOnboarding) {
    setProgresso(p)
    try {
      window.localStorage.setItem(chaveLocal, JSON.stringify(progressoParaLinha(p, inicial.userId)))
    } catch {
      /* sem localStorage, segue só com o servidor */
    }
    if (inicial.demo) return
    const { error } = await supabase
      .from('onboarding_progresso')
      .upsert(progressoParaLinha(p, inicial.userId), { onConflict: 'user_id' })
    if (error) setProgressoSoNoAparelho(true)
  }

  async function avancar(p: ProgressoOnboarding) {
    setErro(null)
    await salvarProgresso(p)
  }

  /* ── Passo 1: plano ────────────────────────────────────────── */
  async function confirmarPlano() {
    setSalvando(true); setErro(null); setAviso(null)
    try {
      if (!inicial.demo && podeGravarPlano(inicial.assinatura?.status)) {
        const { error } = await supabase
          .from('assinaturas')
          .upsert({ user_id: inicial.userId, plano }, { onConflict: 'user_id' })
        if (error) {
          setErro('Não consegui salvar o plano escolhido. Confira a internet e tente de novo — nada foi cobrado.')
          return
        }
      }
      await avancar(concluirPasso({ ...progresso, planoEscolhido: plano }, 'plano'))
    } finally {
      setSalvando(false)
    }
  }

  /* ── Passo 2: loja ─────────────────────────────────────────── */
  async function confirmarLoja() {
    const erros = validarLoja({ nomeLoja, cidade, endereco, horario, whatsappDono })
    if (erros.length) { setErro(erros[0]); return }
    setSalvando(true); setErro(null)
    try {
      if (!inicial.demo) {
        const { error } = await supabase.from('loja_config').upsert(
          {
            user_id: inicial.userId,
            nome_loja: nomeLoja.trim(),
            endereco: [cidade.trim(), endereco.trim()].filter(Boolean).join(' — '),
            horario: horario.trim(),
            owner_phone: whatsappDono.replace(/\D/g, '') || null,
          },
          { onConflict: 'user_id' },
        )
        if (error) {
          setErro('Não consegui salvar os dados da loja. Tente de novo em instantes.')
          return
        }
      }
      await avancar(
        concluirPasso(
          { ...progresso, dados: { ...progresso.dados, cidade: cidade.trim(), nomeLoja: nomeLoja.trim() } },
          'loja',
        ),
      )
    } finally {
      setSalvando(false)
    }
  }

  /* ── Passo 3: produtos ─────────────────────────────────────── */
  async function conferirProdutos() {
    if (inicial.demo) {
      setAviso('Na demonstração o estoque não é consultado nem alterado.')
      return
    }
    setSalvando(true); setErro(null)
    const { count, error } = await supabase
      .from('estoque')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', inicial.userId)
    setSalvando(false)
    if (error) { setErro('Não consegui conferir o estoque agora. Tente de novo.'); return }
    setTotalProdutos(count ?? 0)
    setAviso(
      (count ?? 0) > 0
        ? `Achei ${count} produto${count === 1 ? '' : 's'} no estoque. Pode continuar.`
        : 'Ainda não achei produto cadastrado. Cadastre o primeiro ou deixe pra depois.',
    )
  }

  /* ── Passo 5: Pix ──────────────────────────────────────────── */
  async function confirmarPix() {
    const erros = validarPix(pixTipo, pixChave, pixRecebedor)
    if (erros.length) { setErro(erros[0]); return }
    setSalvando(true); setErro(null)
    try {
      if (!inicial.demo) {
        const { error } = await supabase.from('loja_config').upsert(
          {
            user_id: inicial.userId,
            pix_chave: pixChave.trim(),
            pix_nome_recebedor: pixRecebedor.trim(),
            pix_tipo: pixTipo,
            pix_ativo: true,
          },
          { onConflict: 'user_id' },
        )
        if (error) {
          setErro(
            /pix_/.test(error.message)
              ? 'O Pix ainda não grava neste servidor (falta uma atualização interna). Nada foi salvo — você pode seguir e cadastrar depois em Configurações.'
              : 'Não consegui salvar o Pix. Confira a chave e tente de novo.',
          )
          return
        }
      }
      setPixAtivo(true)
      await avancar(concluirPasso(progresso, 'pix'))
    } finally {
      setSalvando(false)
    }
  }

  async function concluirEntrada() {
    setSalvando(true)
    const final: ProgressoOnboarding = {
      ...concluirPasso(progresso, 'pronto'),
      passoAtual: 'pronto',
      concluidoEm: new Date().toISOString(),
    }
    await salvarProgresso(final)
    setSalvando(false)
    router.push('/dashboard')
  }

  function reiniciarDemo() {
    try { window.localStorage.removeItem(chaveLocal) } catch { /* ignora */ }
    setProgresso({ ...PROGRESSO_INICIAL })
    setErro(null); setAviso(null)
  }

  const itens = checklistFinal({
    planoEscolhido: progresso.planoEscolhido ?? plano,
    nomeLoja: nomeLoja || null,
    totalProdutos,
    whatsapp: whats.estado,
    pixAtivo,
  })
  const indicePasso = PASSOS_ONBOARDING.indexOf(passo)

  return (
    <main className="min-h-screen bg-[#09090b] px-4 py-8">
      <div className="w-full max-w-md mx-auto">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold text-white">Vamos deixar sua loja pronta</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Um passo por vez. Pode parar e voltar depois — o Terny lembra onde você parou.
          </p>
        </div>

        {inicial.demo && (
          <p className="text-sm text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 mb-4">
            <strong>Demonstração:</strong> este preview usa o banco real da Moca.us, então
            aqui <strong>nada é salvo</strong> — nem plano, nem loja, nem Pix. É só pra
            você ver como o lojista novo entra.
          </p>
        )}
        {progressoSoNoAparelho && !inicial.demo && (
          <p className="text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 mb-4">
            Seu progresso está salvo neste aparelho. A sincronização entre aparelhos entra
            junto com a atualização interna do servidor.
          </p>
        )}

        {/* Progresso */}
        <div className="mb-6">
          <div className="flex justify-between text-xs text-zinc-500 mb-2">
            <span>Passo {indicePasso + 1} de {PASSOS_ONBOARDING.length} — {ROTULO_PASSO[passo]}</span>
            <span>{percentualProgresso(progresso)}%</span>
          </div>
          <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#C79A54] to-[#A67C3D] transition-all"
              style={{ width: `${Math.max(8, ((indicePasso + 1) / PASSOS_ONBOARDING.length) * 100)}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 mt-3">
            {PASSOS_ONBOARDING.map((p) => {
              const feito = progresso.passosConcluidos.includes(p)
              const pulado = progresso.passosPulados.includes(p)
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => { setErro(null); setAviso(null); void salvarProgresso({ ...progresso, passoAtual: p }) }}
                  className={`text-xs rounded-full px-2.5 py-1 border transition cursor-pointer ${
                    p === passo
                      ? 'border-[#C79A54] text-[#E0B36A] bg-[#C79A54]/10'
                      : feito
                        ? 'border-emerald-500/40 text-emerald-300'
                        : pulado
                          ? 'border-amber-500/40 text-amber-300'
                          : 'border-zinc-800 text-zinc-500'
                  }`}
                >
                  {feito ? '✓ ' : pulado ? '• ' : ''}{ROTULO_PASSO[p]}
                </button>
              )
            })}
          </div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-2xl">
          {erro && (
            <p className="text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-2.5 mb-4">{erro}</p>
          )}
          {aviso && (
            <p className="text-sm text-zinc-300 bg-zinc-800/60 border border-zinc-700 rounded-lg px-4 py-2.5 mb-4">{aviso}</p>
          )}

          {passo === 'plano' && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="font-semibold text-white">Escolha seu plano</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  Você começa com <strong className="text-zinc-200">{TRIAL_DIAS} dias grátis</strong>,
                  sem cartão. Só paga depois do teste, se quiser continuar — e você confirma antes.
                  Não precisa criar conta em nenhum outro serviço: tudo fica dentro do Terny.
                </p>
                {diasTrial !== null && inicial.assinatura?.status === 'trial' && (
                  <p className="text-sm text-emerald-300 mt-2">
                    Seu teste grátis já está valendo: faltam {diasTrial} dia{diasTrial === 1 ? '' : 's'}.
                  </p>
                )}
                {inicial.assinatura?.status === 'ativa' && (
                  <p className="text-sm text-emerald-300 mt-2">
                    Você já tem plano ativo — esta tela não mexe na sua assinatura.
                  </p>
                )}
              </div>
              {(Object.keys(PLANOS_ENTRADA) as PlanoEntradaId[]).map((id) => {
                const p = PLANOS_ENTRADA[id]
                const escolhido = plano === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPlano(id)}
                    className={`text-left rounded-2xl border p-5 transition cursor-pointer ${
                      escolhido ? 'border-[#C79A54] bg-[#C79A54]/10' : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-baseline justify-between">
                      <span className="font-bold text-white">{p.nome}</span>
                      <span className="text-white">
                        <span className="text-xs text-zinc-500">R$ </span>
                        <span className="text-2xl font-extrabold">{p.preco}</span>
                        <span className="text-xs text-zinc-500">/mês</span>
                      </span>
                    </div>
                    <p className="text-sm text-zinc-400 mt-1">{p.resumo}</p>
                    <ul className="mt-3 space-y-1">
                      {p.itens.map((item) => (
                        <li key={item} className="text-sm text-zinc-300">✓ {item}</li>
                      ))}
                    </ul>
                  </button>
                )
              })}
              <button type="button" onClick={confirmarPlano} disabled={salvando} className={BOTAO_PRINCIPAL}>
                {salvando ? 'Salvando…' : `Começar grátis no ${PLANOS_ENTRADA[plano].nome} →`}
              </button>
            </div>
          )}

          {passo === 'loja' && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="font-semibold text-white">Dados da sua loja</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  É isso que o cliente ouve quando pergunta nome, endereço e horário no WhatsApp.
                </p>
              </div>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Nome da loja
                <input value={nomeLoja} onChange={(e) => setNomeLoja(e.target.value)} placeholder="Ex.: Moda Center" className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Cidade e estado
                <input value={cidade} onChange={(e) => setCidade(e.target.value)} placeholder="Ex.: Barreiras, BA" className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Endereço (rua, número, bairro)
                <input value={endereco} onChange={(e) => setEndereco(e.target.value)} placeholder="Ex.: Av. Paraná, 123 — Centro" className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Horário de funcionamento
                <input value={horario} onChange={(e) => setHorario(e.target.value)} className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Seu WhatsApp (pra receber avisos da loja)
                <input value={whatsappDono} onChange={(e) => setWhatsappDono(e.target.value)} inputMode="tel" placeholder="Ex.: (77) 99999-0000" className={INPUT} />
              </label>
              <button type="button" onClick={confirmarLoja} disabled={salvando} className={BOTAO_PRINCIPAL}>
                {salvando ? 'Salvando…' : 'Salvar e continuar →'}
              </button>
              <Voltar passo="plano" onVoltar={(p) => void salvarProgresso({ ...progresso, passoAtual: p })} />
            </div>
          )}

          {passo === 'produtos' && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="font-semibold text-white">Seus primeiros produtos</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  Sem produto cadastrado, o Terny não tem o que oferecer no WhatsApp.
                  Comece com as peças que mais vendem — foto, tamanho e preço. O resto
                  você cadastra aos poucos, sem pressa.
                </p>
              </div>
              <p className={`text-sm rounded-lg px-4 py-3 border ${totalProdutos > 0 ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20' : 'text-zinc-300 bg-zinc-800/60 border-zinc-700'}`}>
                {totalProdutos > 0
                  ? `✓ ${totalProdutos} produto${totalProdutos === 1 ? '' : 's'} no estoque.`
                  : 'Nenhum produto cadastrado ainda.'}
              </p>
              {!inicial.demo && (
                <Link
                  href="/estoque/novo"
                  onClick={() => void salvarProgresso({ ...progresso, passoAtual: 'produtos' })}
                  className={`${BOTAO_PRINCIPAL} text-center`}
                >
                  Cadastrar produto com foto
                </Link>
              )}
              <button type="button" onClick={conferirProdutos} disabled={salvando} className={BOTAO_SECUNDARIO}>
                {salvando ? 'Conferindo…' : 'Já cadastrei — conferir'}
              </button>
              {totalProdutos > 0 ? (
                <button type="button" onClick={() => void avancar(concluirPasso(progresso, 'produtos'))} className={BOTAO_PRINCIPAL}>
                  Continuar →
                </button>
              ) : (
                <button type="button" onClick={() => void avancar(pularPasso(progresso, 'produtos'))} className={BOTAO_SECUNDARIO}>
                  Cadastrar depois (fica pendente no checklist)
                </button>
              )}
              <Voltar passo="loja" onVoltar={(p) => void salvarProgresso({ ...progresso, passoAtual: p })} />
            </div>
          )}

          {passo === 'whatsapp' && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="font-semibold text-white">{whats.titulo}</h2>
                <p className="text-sm text-zinc-400 mt-1">{whats.explicacao}</p>
              </div>

              {whats.estado !== 'conectado' && (
                <div className="text-sm text-zinc-300 bg-zinc-800/60 border border-zinc-700 rounded-xl px-4 py-3">
                  <p className="font-medium text-white mb-2">O que só você consegue fazer:</p>
                  <ul className="space-y-1.5 list-disc pl-5">
                    <li>Entrar com a conta Meta (Facebook) da sua loja na janela oficial.</li>
                    <li>Confirmar o número da loja com o código que a Meta mandar.</li>
                    <li>Enviar documento da empresa, se a Meta pedir verificação.</li>
                    <li>Cadastrar a forma de pagamento das conversas na Meta, se ela pedir.</li>
                  </ul>
                  <p className="text-xs text-zinc-500 mt-3">
                    Confira na janela da Meta o que acontece com o número antes de confirmar —
                    o Terny não promete manter o aplicativo comum no mesmo número.
                  </p>
                </div>
              )}

              {whats.estado === 'conectado' ? (
                <button type="button" onClick={() => void avancar(concluirPasso(progresso, 'whatsapp'))} className={BOTAO_PRINCIPAL}>
                  Continuar →
                </button>
              ) : (
                <>
                  {whats.estado === 'nao_conectado' && !inicial.demo && (
                    <MetaEmbeddedSignup
                      onDone={(msg, ok) => {
                        if (ok) {
                          setWhatsConectado(true)
                          setAviso('WhatsApp conectado. Os modelos de mensagem entram em aprovação na Meta.')
                          setErro(null)
                        } else {
                          setErro(`${msg} Nada foi conectado — você pode tentar de novo ou deixar pra depois.`)
                        }
                      }}
                    />
                  )}
                  {!inicial.demo && (
                    <Link href="/configuracoes/loja" className={`${BOTAO_SECUNDARIO} text-center`}>
                      Abrir configurações de WhatsApp
                    </Link>
                  )}
                  <button type="button" onClick={() => void avancar(pularPasso(progresso, 'whatsapp'))} className={BOTAO_SECUNDARIO}>
                    Conectar depois (fica pendente no checklist)
                  </button>
                </>
              )}
              <Voltar passo="produtos" onVoltar={(p) => void salvarProgresso({ ...progresso, passoAtual: p })} />
            </div>
          )}

          {passo === 'pix' && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="font-semibold text-white">Pix da loja</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  É esta chave que vai pro cliente fechar a compra na conversa.
                  Confira o nome do recebedor exatamente como aparece no banco —
                  é esse nome que o cliente confere antes de pagar.
                </p>
                {pixAtivo && !inicial.demo && (
                  <p className="text-sm text-emerald-300 mt-2">✓ Já existe um Pix ativo salvo pra esta loja.</p>
                )}
                {!inicial.pix.disponivel && !inicial.demo && (
                  <p className="text-sm text-amber-300 mt-2">
                    Atenção: neste servidor o Pix ainda não grava (falta atualização interna).
                    Se salvar e der erro, siga e cadastre depois em Configurações.
                  </p>
                )}
              </div>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Tipo da chave
                <select value={pixTipo} onChange={(e) => setPixTipo(e.target.value)} className={INPUT}>
                  <option value="cnpj">CNPJ</option>
                  <option value="cpf">CPF</option>
                  <option value="telefone">Telefone</option>
                  <option value="email">E-mail</option>
                  <option value="aleatoria">Chave aleatória</option>
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Chave Pix da loja
                <input value={pixChave} onChange={(e) => setPixChave(e.target.value)} autoComplete="off" placeholder="Cole a chave Pix" className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-zinc-300">
                Nome do recebedor (como aparece no banco)
                <input value={pixRecebedor} onChange={(e) => setPixRecebedor(e.target.value)} placeholder="Exatamente como o cliente vê ao pagar" className={INPUT} />
              </label>
              <button type="button" onClick={confirmarPix} disabled={salvando} className={BOTAO_PRINCIPAL}>
                {salvando ? 'Salvando…' : inicial.demo ? 'Testar preenchimento (não salva) →' : 'Salvar Pix e continuar →'}
              </button>
              <button type="button" onClick={() => void avancar(pularPasso(progresso, 'pix'))} className={BOTAO_SECUNDARIO}>
                Cadastrar depois (fica pendente no checklist)
              </button>
              <Voltar passo="whatsapp" onVoltar={(p) => void salvarProgresso({ ...progresso, passoAtual: p })} />
            </div>
          )}

          {passo === 'pronto' && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="font-semibold text-white">
                  {tudoPronto(itens) ? 'Sua loja está pronta 🎉' : 'Quase lá — olha o que falta'}
                </h2>
                <p className="text-sm text-zinc-400 mt-1">
                  {tudoPronto(itens)
                    ? 'Tudo conectado. Agora é vender: o painel mostra quem chamar hoje.'
                    : 'Você já pode entrar e usar o Terny. O que está pendente continua aqui no checklist e em Configurações — nada foi marcado como pronto sem estar.'}
                </p>
                {diasTrial !== null && inicial.assinatura?.status === 'trial' && (
                  <p className="text-sm text-zinc-300 mt-2">
                    Teste grátis: faltam {diasTrial} dia{diasTrial === 1 ? '' : 's'}. Sem cartão cadastrado.
                  </p>
                )}
              </div>
              <ul className="space-y-2.5">
                {itens.map((item) => (
                  <li key={item.id} className="flex gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-3">
                    <span aria-hidden className={item.estado === 'feito' ? 'text-emerald-300' : item.estado === 'so_voce' ? 'text-amber-300' : 'text-zinc-500'}>
                      {item.estado === 'feito' ? '✓' : item.estado === 'so_voce' ? '!' : '○'}
                    </span>
                    <div className="flex-1">
                      <p className="text-sm font-medium text-white">
                        {item.titulo}
                        {item.estado === 'so_voce' && <span className="text-xs text-amber-300 font-normal"> — só você consegue</span>}
                      </p>
                      <p className="text-xs text-zinc-400 mt-0.5">{item.detalhe}</p>
                      {item.estado !== 'feito' && !inicial.demo && (
                        <Link href={item.href} className="text-xs text-[#E0B36A] underline underline-offset-2">
                          Resolver agora
                        </Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={concluirEntrada} disabled={salvando} className={BOTAO_PRINCIPAL}>
                {salvando ? 'Entrando…' : tudoPronto(itens) ? 'Entrar no Terny →' : 'Entrar mesmo assim →'}
              </button>
              {inicial.demo && (
                <button type="button" onClick={reiniciarDemo} className={BOTAO_SECUNDARIO}>
                  Reiniciar demonstração
                </button>
              )}
              <Voltar passo="pix" onVoltar={(p) => void salvarProgresso({ ...progresso, passoAtual: p })} />
            </div>
          )}
        </div>

        <p className="text-center text-xs text-zinc-600 mt-4">
          Travou em algum passo? Pode fechar e voltar depois pelo login — você continua daqui.
        </p>
      </div>
    </main>
  )
}

function Voltar({
  passo,
  onVoltar,
}: {
  passo: PassoOnboarding
  onVoltar: (p: PassoOnboarding) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onVoltar(passo)}
      className="text-sm text-zinc-500 hover:text-zinc-300 transition cursor-pointer self-start"
    >
      ← Voltar
    </button>
  )
}
