/* ══════════════════════════════════════════════════════════════
   ENTRADA GUIADA DO LOJISTA (onboarding) — lógica pura, testável

   Um passo por vez, em português simples:
   plano → loja → produtos → WhatsApp → Pix → pronto.

   Regras que este arquivo garante:
   - o lojista NÃO cria conta em outro serviço nem conecta chave
     nenhuma: a inteligência fica dentro do Terny;
   - nada aqui finge sucesso: WhatsApp/Pix/produto só contam como
     prontos quando o fato existe no banco;
   - progresso é retomável (passo atual + concluídos + pulados);
   - loja antiga sem linha de progresso (ex.: Moca.us) nunca é
     jogada de volta pro onboarding no login.
   ══════════════════════════════════════════════════════════════ */

export const PASSOS_ONBOARDING = [
  'plano',
  'loja',
  'produtos',
  'whatsapp',
  'pix',
  'pronto',
] as const

export type PassoOnboarding = (typeof PASSOS_ONBOARDING)[number]

export const ROTULO_PASSO: Record<PassoOnboarding, string> = {
  plano: 'Plano',
  loja: 'Sua loja',
  produtos: 'Produtos',
  whatsapp: 'WhatsApp',
  pix: 'Pix',
  pronto: 'Pronto',
}

export type PlanoEntradaId = 'essencial' | 'pro'

/* Preço de entrada aprovado em 16/12/2026. A cobrança em si é do
   setor de assinatura (lib/assinatura.ts) — os valores têm que ser
   os mesmos lá e aqui; o teste trava 149/249 pra ninguém divergir
   sem perceber. */
export const PLANOS_ENTRADA: Record<
  PlanoEntradaId,
  { nome: string; preco: number; resumo: string; itens: string[] }
> = {
  essencial: {
    nome: 'Essencial',
    preco: 149,
    resumo: 'Pra loja que quer começar a vender pelo WhatsApp sem complicação.',
    itens: [
      'Atendimento no WhatsApp da loja',
      'Estoque e clientes organizados',
      'Oportunidades do dia: quem chamar hoje',
      'Pix pra fechar a venda na conversa',
    ],
  },
  pro: {
    nome: 'Pro',
    preco: 249,
    resumo: 'Pra loja que quer o Terny trabalhando todo dia, com automação.',
    itens: [
      'Tudo do Essencial',
      'Campanhas e lembretes automáticos',
      'Pós-venda e aniversário automáticos',
      'Plano de meta e aprendizado do que vende',
    ],
  },
}

export const TRIAL_DIAS = 14

export function planoValido(v: unknown): v is PlanoEntradaId {
  return v === 'essencial' || v === 'pro'
}

export function passoValido(v: unknown): v is PassoOnboarding {
  return typeof v === 'string' && (PASSOS_ONBOARDING as readonly string[]).includes(v)
}

export interface ProgressoOnboarding {
  passoAtual: PassoOnboarding
  planoEscolhido: PlanoEntradaId | null
  passosConcluidos: PassoOnboarding[]
  passosPulados: PassoOnboarding[]
  /** Rascunho leve (ex.: cidade separada do endereço). Nunca guardar chave Pix/token aqui. */
  dados: Record<string, string>
  concluidoEm: string | null
}

export const PROGRESSO_INICIAL: ProgressoOnboarding = {
  passoAtual: 'plano',
  planoEscolhido: null,
  passosConcluidos: [],
  passosPulados: [],
  dados: {},
  concluidoEm: null,
}

type LinhaProgresso = {
  passo_atual?: unknown
  plano_escolhido?: unknown
  passos_concluidos?: unknown
  passos_pulados?: unknown
  dados?: unknown
  concluido_em?: unknown
} | null | undefined

function listaPassos(v: unknown): PassoOnboarding[] {
  if (!Array.isArray(v)) return []
  return [...new Set(v.filter(passoValido))]
}

/** Normaliza a linha do banco (ou lixo) num progresso seguro. */
export function normalizarProgresso(linha: LinhaProgresso): ProgressoOnboarding {
  if (!linha || typeof linha !== 'object') return { ...PROGRESSO_INICIAL }
  const dadosBrutos =
    linha.dados && typeof linha.dados === 'object' && !Array.isArray(linha.dados)
      ? (linha.dados as Record<string, unknown>)
      : {}
  const dados: Record<string, string> = {}
  for (const [k, v] of Object.entries(dadosBrutos)) {
    if (typeof v === 'string' && k.length <= 40) dados[k] = v.slice(0, 300)
  }
  return {
    passoAtual: passoValido(linha.passo_atual) ? linha.passo_atual : 'plano',
    planoEscolhido: planoValido(linha.plano_escolhido) ? linha.plano_escolhido : null,
    passosConcluidos: listaPassos(linha.passos_concluidos),
    passosPulados: listaPassos(linha.passos_pulados),
    dados,
    concluidoEm: typeof linha.concluido_em === 'string' ? linha.concluido_em : null,
  }
}

export function progressoParaLinha(p: ProgressoOnboarding, userId: string) {
  return {
    user_id: userId,
    passo_atual: p.passoAtual,
    plano_escolhido: p.planoEscolhido,
    passos_concluidos: p.passosConcluidos,
    passos_pulados: p.passosPulados,
    dados: p.dados,
    concluido_em: p.concluidoEm,
    atualizado_em: new Date().toISOString(),
  }
}

/** Avança marcando o passo como concluído (e tirando de "pulado"). */
export function concluirPasso(
  p: ProgressoOnboarding,
  passo: PassoOnboarding,
): ProgressoOnboarding {
  const i = PASSOS_ONBOARDING.indexOf(passo)
  const proximo = PASSOS_ONBOARDING[Math.min(i + 1, PASSOS_ONBOARDING.length - 1)]
  return {
    ...p,
    passoAtual: proximo,
    passosConcluidos: [...new Set([...p.passosConcluidos, passo])],
    passosPulados: p.passosPulados.filter((x) => x !== passo),
  }
}

/** Avança marcando o passo como pulado — pendência honesta, não "pronto". */
export function pularPasso(
  p: ProgressoOnboarding,
  passo: PassoOnboarding,
): ProgressoOnboarding {
  const i = PASSOS_ONBOARDING.indexOf(passo)
  const proximo = PASSOS_ONBOARDING[Math.min(i + 1, PASSOS_ONBOARDING.length - 1)]
  return {
    ...p,
    passoAtual: proximo,
    passosPulados: [...new Set([...p.passosPulados, passo])],
    passosConcluidos: p.passosConcluidos.filter((x) => x !== passo),
  }
}

export function percentualProgresso(p: ProgressoOnboarding): number {
  const feitos = p.passosConcluidos.length
  return Math.round((feitos / PASSOS_ONBOARDING.length) * 100)
}

/**
 * Pra onde o login manda a pessoa.
 * Só volta pro onboarding quem TEM progresso começado e não concluído.
 * Loja antiga sem linha (Moca.us) e erro de leitura caem no painel —
 * nunca prender quem já usa o sistema.
 */
export function destinoAposLogin(linha: LinhaProgresso): '/onboarding' | '/dashboard' {
  if (!linha || typeof linha !== 'object') return '/dashboard'
  return linha.concluido_em ? '/dashboard' : '/onboarding'
}

/** Só grava plano escolhido em quem está em teste/sem assinatura.
    Quem já paga ('ativa') nunca é rebaixado pelo onboarding. */
export function podeGravarPlano(statusAssinatura: string | null | undefined): boolean {
  return !statusAssinatura || statusAssinatura === 'trial'
}

export function diasRestantesTrial(
  trialAte: string | null | undefined,
  agora: Date = new Date(),
): number | null {
  if (!trialAte) return null
  const fim = new Date(trialAte).getTime()
  if (Number.isNaN(fim)) return null
  return Math.max(0, Math.ceil((fim - agora.getTime()) / 86_400_000))
}

/* ── Validações em português simples ─────────────────────────── */

export function apenasDigitos(v: string): string {
  return (v ?? '').replace(/\D/g, '')
}

/** Telefone BR com DDD: 10 ou 11 dígitos (aceita +55 na frente). */
export function telefoneBrValido(v: string): boolean {
  let d = apenasDigitos(v)
  if (d.startsWith('55') && d.length > 11) d = d.slice(2)
  return d.length === 10 || d.length === 11
}

export interface DadosLojaEntrada {
  nomeLoja: string
  cidade: string
  endereco: string
  horario: string
  whatsappDono: string
}

export function validarLoja(d: DadosLojaEntrada): string[] {
  const erros: string[] = []
  if (d.nomeLoja.trim().length < 2) erros.push('Escreva o nome da loja.')
  if (d.cidade.trim().length < 2) erros.push('Escreva a cidade e o estado (ex.: Barreiras, BA).')
  if (d.horario.trim().length < 3) erros.push('Escreva o horário de funcionamento.')
  if (d.whatsappDono.trim() && !telefoneBrValido(d.whatsappDono)) {
    erros.push('Confira o WhatsApp do dono: precisa ter DDD + número.')
  }
  return erros
}

export type TipoChavePix = 'cnpj' | 'cpf' | 'telefone' | 'email' | 'aleatoria'

export function validarPix(
  tipo: string,
  chave: string,
  nomeRecebedor: string,
): string[] {
  const erros: string[] = []
  const c = chave.trim()
  if (!c) erros.push('Cole a chave Pix da loja.')
  else if (tipo === 'cnpj' && apenasDigitos(c).length !== 14)
    erros.push('CNPJ precisa ter 14 números. Confira a chave.')
  else if (tipo === 'cpf' && apenasDigitos(c).length !== 11)
    erros.push('CPF precisa ter 11 números. Confira a chave.')
  else if (tipo === 'telefone' && !telefoneBrValido(c))
    erros.push('Telefone da chave Pix precisa ter DDD + número.')
  else if (tipo === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c))
    erros.push('Confira o e-mail da chave Pix.')
  else if (tipo === 'aleatoria' && c.length < 10)
    erros.push('A chave aleatória parece curta demais. Cole ela inteira.')
  if (nomeRecebedor.trim().length < 2) {
    erros.push('Escreva o nome do recebedor exatamente como aparece no banco.')
  }
  return erros
}

/* ── Estado honesto de cada peça ─────────────────────────────── */

export type EstadoWhatsapp = 'conectado' | 'nao_conectado' | 'indisponivel'

export function estadoWhatsapp(fatos: {
  provider: string | null | undefined
  temPhoneNumberId: boolean
  temToken: boolean
  conexaoAutomaticaDisponivel: boolean
}): { estado: EstadoWhatsapp; titulo: string; explicacao: string } {
  if (fatos.provider === 'meta' && fatos.temPhoneNumberId && fatos.temToken) {
    return {
      estado: 'conectado',
      titulo: 'WhatsApp oficial conectado',
      explicacao:
        'O número desta loja já está ligado no Terny. Se trocar de número um dia, você reconecta em Configurações.',
    }
  }
  if (!fatos.conexaoAutomaticaDisponivel) {
    return {
      estado: 'indisponivel',
      titulo: 'Conexão automática ainda não liberada',
      explicacao:
        'A ligação automática com a Meta ainda não está habilitada neste servidor (depende de aprovação da Meta pro Terny). Não é erro seu: você pode seguir a entrada e conectar depois em Configurações — o Terny avisa aqui quando liberar, sem fingir que conectou.',
    }
  }
  return {
    estado: 'nao_conectado',
    titulo: 'Conectar o WhatsApp oficial da loja',
    explicacao:
      'Você entra com a conta Meta da sua loja na janela oficial e confirma o número. A Meta pode pedir documento da empresa e uma forma de pagamento pras conversas — isso só você consegue fazer, ninguém pode fazer por você.',
  }
}

export interface FatosLoja {
  planoEscolhido: PlanoEntradaId | null
  nomeLoja: string | null | undefined
  totalProdutos: number
  whatsapp: EstadoWhatsapp
  pixAtivo: boolean
}

export interface ItemChecklist {
  id: PassoOnboarding
  titulo: string
  estado: 'feito' | 'pendente' | 'so_voce'
  detalhe: string
  href: string
}

/** Checklist final baseado em fato, não em clique: pular ≠ pronto. */
export function checklistFinal(f: FatosLoja): ItemChecklist[] {
  return [
    {
      id: 'plano',
      titulo: 'Plano escolhido',
      estado: f.planoEscolhido ? 'feito' : 'pendente',
      detalhe: f.planoEscolhido
        ? `${PLANOS_ENTRADA[f.planoEscolhido].nome} — R$ ${PLANOS_ENTRADA[f.planoEscolhido].preco}/mês depois do teste grátis de ${TRIAL_DIAS} dias.`
        : 'Escolha Essencial ou Pro pra começar o teste grátis.',
      href: '/onboarding',
    },
    {
      id: 'loja',
      titulo: 'Dados da loja',
      estado: f.nomeLoja?.trim() ? 'feito' : 'pendente',
      detalhe: f.nomeLoja?.trim()
        ? `${f.nomeLoja.trim()} — nome, endereço e horário salvos.`
        : 'Falta nome, cidade e horário da loja.',
      href: '/configuracoes/loja',
    },
    {
      id: 'produtos',
      titulo: 'Produtos no estoque',
      estado: f.totalProdutos > 0 ? 'feito' : 'pendente',
      detalhe:
        f.totalProdutos > 0
          ? `${f.totalProdutos} produto${f.totalProdutos === 1 ? '' : 's'} cadastrado${f.totalProdutos === 1 ? '' : 's'}.`
          : 'Nenhum produto ainda. Cadastre o primeiro com foto pra poder oferecer no WhatsApp.',
      href: '/estoque/novo',
    },
    {
      id: 'whatsapp',
      titulo: 'WhatsApp oficial conectado',
      estado: f.whatsapp === 'conectado' ? 'feito' : 'so_voce',
      detalhe:
        f.whatsapp === 'conectado'
          ? 'Número da loja ligado no Terny.'
          : f.whatsapp === 'indisponivel'
            ? 'Conexão automática ainda não liberada no servidor (aprovação da Meta). Conectar depois em Configurações.'
            : 'Só você consegue: entrar na conta Meta da loja e confirmar o número.',
      href: '/configuracoes/loja',
    },
    {
      id: 'pix',
      titulo: 'Pix da loja pra fechar venda',
      estado: f.pixAtivo ? 'feito' : 'so_voce',
      detalhe: f.pixAtivo
        ? 'Chave Pix ativa — confira sempre o nome do recebedor.'
        : 'Só você consegue: colar a chave Pix da loja e conferir o nome do recebedor.',
      href: '/configuracoes/loja',
    },
  ]
}

export function tudoPronto(itens: ItemChecklist[]): boolean {
  return itens.every((i) => i.estado === 'feito')
}
