import Link from 'next/link'
import type { Metadata } from 'next'
import { Wordmark } from '@/app/components/Wordmark'
import { Fraunces } from 'next/font/google'
import { createClient } from '@/lib/supabase/server'

const display = Fraunces({ subsets: ['latin'], weight: ['500', '600'] })

export const metadata: Metadata = {
  title: 'Terny — um vendedor no WhatsApp pra sua loja de roupas',
  description:
    'O Terny atende no WhatsApp com seu estoque real, monta o plano do dia pra bater a meta e mostra quais vendas vieram da inteligência. Feito pra loja de roupas pequena e familiar.',
}

/* Planos do modelo de negócio (16/12/2026): inteligência dentro do Terny,
   custo embutido no plano. Recurso que gasta mais (disparo em massa, foto
   melhorada sem limite) só no plano de cima, com franquia clara. */
const PLANOS = [
  {
    nome: 'Essencial',
    preco: '149',
    destaque: false,
    desc: 'Pra loja de 1 ou 2 pessoas que quer organizar e começar a vender pelo WhatsApp.',
    itens: [
      'Estoque, vendas, clientes, condicional e crediário',
      'Agente vendedor no WhatsApp — 200 conversas por mês',
      'Transcrição de áudio do cliente',
      '50 fotos de produto melhoradas por mês',
      '50 mensagens de campanha incluídas por mês',
      'Plano da meta semanal',
      'Relatório das vendas que vieram do Terny',
    ],
  },
  {
    nome: 'Pro',
    preco: '249',
    destaque: true,
    desc: 'Pra loja familiar que quer o WhatsApp vendendo todo dia, sem depender só de você.',
    itens: [
      'Tudo do Essencial',
      'Agente vendedor no WhatsApp — 600 conversas por mês',
      'Plano da meta diário, vivo, conforme a loja vende',
      '150 fotos de produto melhoradas por mês',
      '100 mensagens de campanha incluídas por mês',
      'Agente de Compras: quanto comprar por marca e categoria',
      'Relatório das vendas que vieram do Terny',
    ],
  },
]

const PASSOS = [
  {
    n: '1',
    t: 'Você cadastra a loja',
    d: 'Estoque com foto, tamanho e preço, e seus clientes. É isso que o Terny usa pra vender — nada de resposta inventada.',
  },
  {
    n: '2',
    t: 'O cliente chama no WhatsApp',
    d: 'O agente vendedor responde, ouve áudio, mostra a peça certa no tamanho certo e conduz a venda com o estoque real da loja.',
  },
  {
    n: '3',
    t: 'Você entra só onde importa',
    d: 'Desconto fora do preço, reserva, crediário, troca: o Terny trava e te chama antes de responder. O resto ele resolve.',
  },
]

const FAZ = [
  {
    t: 'Agente vendedor no WhatsApp',
    d: 'Atende quem chama, filtra curioso de campanha, manda pouca foto certa — não duzentas — e fecha a venda no Pix. Você confere se o dinheiro caiu antes de confirmar; comprovante sozinho nunca confirma pagamento.',
  },
  {
    t: 'Plano da meta, todo dia',
    d: 'Você diz a meta do mês. O Terny lê o que já vendeu, o que falta, o estoque parado e as datas que vêm aí — Natal, Dia dos Pais, aniversário de cliente — e monta o plano do dia: o que priorizar e quem chamar. Você aprova antes de qualquer mensagem sair.',
  },
  {
    t: 'Você vê se o Terny se pagou',
    d: 'Toda venda que nasceu de um atendimento, de uma campanha ou do plano fica marcada com a origem. No fim do mês você abre e vê: quantas vendas vieram da inteligência e quanto de margem elas trouxeram, ao lado da mensalidade. Sem inflar número: venda de balcão sem toque do Terny não conta.',
  },
  {
    t: 'A loja organizada num lugar só',
    d: 'Estoque por tamanho, venda lançada baixando o estoque, condicional com retorno, crediário completo com histórico de pagamento, score de bom pagador e recibo no WhatsApp. E a foto do produto sai no padrão da loja: peça passada, reta, fundo limpo — fiel à cor e à logo.',
  },
]

const FAQ = [
  {
    q: 'Preciso entender de tecnologia ou de marketing?',
    a: 'Não. O Terny foi feito pra quem é do balcão: tudo em português, direto, e nada sai pra cliente sem a sua aprovação onde importa. Você cuida da loja; ele cuida de atender, chamar e organizar.',
  },
  {
    q: 'O agente pode dar desconto ou prometer o que não tem?',
    a: 'Não. Ele vende com preço e estoque reais do seu cadastro. Pediu desconto, reserva ou crediário, ele para e te chama. Quem decide é você.',
  },
  {
    q: 'E se eu quiser atender eu mesmo?',
    a: 'Você assume a conversa com um botão e o agente para na hora. Quando terminar, devolve pra ele continuar.',
  },
  {
    q: 'Serve pra loja grande, rede?',
    a: 'O Terny foi feito pra loja pequena e média, familiar, de até uns 10 funcionários. Rede grande é outro contrato, com limite e suporte próprios — fala com a gente.',
  },
  {
    q: 'Tem custo além da mensalidade?',
    a: 'A inteligência já vai embutida no plano. O que tem franquia é disparo de campanha e foto melhorada, porque é o que custa de verdade. Antes de disparar, a tela mostra quanto vai usar. Sem surpresa na fatura e sem cortar atendimento no meio de conversa.',
  },
]

export default async function LandingPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const cta = user ? '/dashboard' : '/signup'
  const ctaTexto = user ? 'Ir pro painel' : 'Começar agora'

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F5EFE6] antialiased selection:bg-[#C79A54]/30">
      {/* Nav */}
      <nav className="sticky top-0 z-40 backdrop-blur-xl bg-[#0B0B0D]/80 border-b border-[#C79A54]/15">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Logo />
            <Wordmark className="text-lg" />
          </div>
          <div className="flex items-center gap-1">
            <a href="#como-funciona" className="hidden sm:inline text-sm text-zinc-400 hover:text-[#F5EFE6] px-3 py-2 rounded-lg transition">Como funciona</a>
            <a href="#o-que-faz" className="hidden sm:inline text-sm text-zinc-400 hover:text-[#F5EFE6] px-3 py-2 rounded-lg transition">O que faz</a>
            <a href="#planos" className="hidden sm:inline text-sm text-zinc-400 hover:text-[#F5EFE6] px-3 py-2 rounded-lg transition">Planos</a>
            {user ? (
              <Link href="/dashboard" className="text-sm font-semibold bg-[#C79A54] text-[#16151A] hover:bg-[#E0B36A] rounded-full px-4 py-2 transition">Ir pro painel</Link>
            ) : (
              <>
                <Link href="/login" className="text-sm text-zinc-300 hover:text-white px-3 py-2 transition">Entrar</Link>
                <Link href="/signup" className="text-sm font-semibold bg-[#C79A54] text-[#16151A] hover:bg-[#E0B36A] rounded-full px-4 py-2 transition">Começar</Link>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(70%_55%_at_50%_-10%,rgba(199,154,84,0.16),transparent_60%)]" />
        <div className="relative max-w-4xl mx-auto px-6 pt-24 pb-20 text-center">
          <div className="mx-auto mb-8 h-px w-24 bg-gradient-to-r from-transparent via-[#C79A54] to-transparent" />
          <span className="inline-flex items-center gap-2 text-xs font-medium text-zinc-300 bg-white/5 border border-white/10 rounded-full px-3.5 py-1.5 mb-7">
            Pra loja de roupas pequena e familiar
          </span>
          <h1 className={`${display.className} text-[2.6rem] sm:text-[4rem] font-semibold tracking-[-0.02em] leading-[1.05]`}>
            Um vendedor no WhatsApp<br />
            <span className="italic text-[#E0B36A]">pra sua loja</span>
          </h1>
          <p className="text-lg sm:text-xl text-zinc-400 mt-7 max-w-2xl mx-auto leading-relaxed">
            Você trabalha sozinho ou com pouca gente e não dá conta de atender todo mundo.
            O Terny atende no WhatsApp com seu <span className="text-zinc-100">estoque real</span>, chama
            o cliente que sumiu e monta o plano do dia pra bater a meta — e te chama só onde
            precisa da sua decisão.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mt-10">
            <Link href={cta} className="group w-full sm:w-auto text-center font-semibold bg-[#C79A54] text-[#16151A] hover:bg-[#E0B36A] rounded-full px-8 py-4 transition shadow-2xl shadow-[#3a2c14]/40">
              {ctaTexto} <span className="inline-block transition-transform group-hover:translate-x-0.5">→</span>
            </Link>
            <a href="#como-funciona" className="w-full sm:w-auto text-center text-zinc-200 border border-white/10 hover:border-[#C79A54]/50 bg-white/[0.02] rounded-full px-8 py-4 transition">Ver como funciona</a>
          </div>
          <p className="text-xs text-zinc-500 mt-5">Sem precisar criar outra conta de IA · a inteligência já vem dentro do Terny · você aprova o que importa</p>
        </div>
      </section>

      {/* Como funciona */}
      <section id="como-funciona" className="max-w-5xl mx-auto px-6 py-20">
        <div className="text-center mb-12">
          <p className="text-sm font-semibold text-[#E0B36A] mb-2">Como funciona</p>
          <h2 className={`${display.className} text-3xl sm:text-4xl font-semibold tracking-tight`}>Simples, do jeito da loja</h2>
        </div>
        <div className="grid sm:grid-cols-3 gap-4">
          {PASSOS.map(p => (
            <div key={p.n} className="rounded-2xl border border-white/10 bg-white/[0.02] p-6">
              <div className={`${display.className} text-3xl italic text-[#C79A54] mb-3`}>{p.n}</div>
              <h3 className="font-semibold text-white">{p.t}</h3>
              <p className="text-sm text-zinc-400 mt-2 leading-relaxed">{p.d}</p>
            </div>
          ))}
        </div>

        {/* Exemplo de conversa (ilustrativo) */}
        <div className="mt-10 max-w-xl mx-auto rounded-3xl border border-[#C79A54]/25 bg-gradient-to-b from-[#C79A54]/10 to-transparent p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#E0B36A] mb-5 text-center">Exemplo de atendimento</p>
          <div className="flex flex-col gap-3 text-sm leading-relaxed">
            <div className="self-start max-w-[85%] rounded-2xl rounded-bl-md bg-white/10 px-4 py-3 text-zinc-100">
              🎧 <span className="italic text-zinc-300">áudio transcrito:</span> “Fala, meu jovem. Tem polo preta no M?”
            </div>
            <div className="self-end max-w-[85%] rounded-2xl rounded-br-md bg-[#C79A54] px-4 py-3 text-[#16151A] font-medium">
              Fala! Tem sim, acabei de conferir aqui. Te mando a foto dela 👇
            </div>
            <div className="self-start max-w-[85%] rounded-2xl rounded-bl-md bg-white/10 px-4 py-3 text-zinc-100">
              Faz por 200 pra mim?
            </div>
            <div className="self-center text-xs text-zinc-400 border border-white/10 bg-white/5 rounded-full px-3.5 py-1.5">
              ⏸ Desconto: o Terny parou e chamou você antes de responder
            </div>
          </div>
        </div>
      </section>

      {/* O que faz */}
      <section id="o-que-faz" className="max-w-5xl mx-auto px-6 py-20">
        <div className="text-center mb-12">
          <p className="text-sm font-semibold text-[#E0B36A] mb-2">O que o Terny faz</p>
          <h2 className={`${display.className} text-3xl sm:text-4xl font-semibold tracking-tight`}>Não é só guardar dado.<br className="hidden sm:block" /> É vender mais com o que você já tem.</h2>
          <p className="text-zinc-400 mt-3 max-w-xl mx-auto">
            Seus clientes, seu estoque e suas vendas viram ação: quem chamar, o que oferecer, quando oferecer.
          </p>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          {FAZ.map(x => (
            <div key={x.t} className="rounded-2xl border border-white/10 bg-white/[0.02] p-6">
              <div className="w-8 h-px bg-[#C79A54] mb-4" />
              <h3 className="font-semibold text-white">{x.t}</h3>
              <p className="text-sm text-zinc-400 mt-2 leading-relaxed">{x.d}</p>
            </div>
          ))}
        </div>
        <p className="text-center text-sm text-zinc-400 mt-10 max-w-2xl mx-auto leading-relaxed">
          Feito e testado numa loja de verdade, de cidade pequena, onde o dono trabalha sozinho.
          O que funciona lá é o que entra aqui — nada de promessa que o produto ainda não cumpre.
        </p>
      </section>

      {/* Planos */}
      <section id="planos" className="max-w-4xl mx-auto px-6 py-20">
        <div className="text-center mb-12">
          <p className="text-sm font-semibold text-[#E0B36A] mb-2">Planos</p>
          <h2 className={`${display.className} text-3xl sm:text-4xl font-semibold tracking-tight`}>Preço claro, sem surpresa</h2>
          <p className="text-zinc-400 mt-3 max-w-xl mx-auto">
            A inteligência já vem dentro do plano — você não cria nem conecta outra conta.
            Recurso que gasta mais fica no plano de cima, com franquia mostrada antes de usar.
          </p>
        </div>
        <div className="grid sm:grid-cols-2 gap-5">
          {PLANOS.map(p => (
            <div key={p.nome} className={`relative rounded-3xl border p-7 flex flex-col ${p.destaque ? 'border-[#C79A54]/50 bg-gradient-to-b from-[#C79A54]/12 to-transparent' : 'border-white/10 bg-white/[0.02]'}`}>
              {p.destaque && <span className="absolute top-5 right-5 text-[11px] font-bold text-[#16151A] bg-[#C79A54] rounded-full px-2.5 py-1">Principal</span>}
              <h3 className={`${display.className} text-xl font-semibold`}>{p.nome}</h3>
              <p className="text-sm text-zinc-400 mt-1 mb-5">{p.desc}</p>
              <div className="flex items-end gap-1 mb-6">
                <span className="text-sm text-zinc-500 mb-1.5">R$</span>
                <span className={`${display.className} text-5xl font-semibold tracking-tight`}>{p.preco}</span>
                <span className="text-sm text-zinc-500 mb-1.5">/mês</span>
              </div>
              <ul className="flex flex-col gap-2.5 mb-7 flex-1">
                {p.itens.map(it => (
                  <li key={it} className="flex items-start gap-2.5 text-sm text-zinc-300">
                    <span className="text-[#C79A54] mt-0.5 shrink-0">✓</span>{it}
                  </li>
                ))}
              </ul>
              <Link href="/signup" className={`text-center font-semibold rounded-full px-5 py-3.5 transition ${p.destaque ? 'bg-[#C79A54] text-[#16151A] hover:bg-[#E0B36A]' : 'bg-white/10 hover:bg-white/15 text-white'}`}>
                Começar com {p.nome}
              </Link>
            </div>
          ))}
        </div>
        <p className="text-center text-xs text-zinc-500 mt-5">
          Loja grande ou rede: contrato separado. Implantação e condições a gente combina na conversa, sem letra miúda.
        </p>
      </section>

      {/* FAQ */}
      <section className="max-w-3xl mx-auto px-6 py-16">
        <div className="text-center mb-10">
          <h2 className={`${display.className} text-3xl font-semibold tracking-tight`}>Perguntas de quem é do balcão</h2>
        </div>
        <div className="flex flex-col gap-3">
          {FAQ.map(x => (
            <div key={x.q} className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
              <h3 className="font-semibold text-white text-sm sm:text-base">{x.q}</h3>
              <p className="text-sm text-zinc-400 mt-1.5 leading-relaxed">{x.a}</p>
            </div>
          ))}
        </div>
      </section>

      {/* CTA final */}
      <section className="max-w-4xl mx-auto px-6 pb-24 pt-8">
        <div className="relative overflow-hidden rounded-[2rem] border border-[#C79A54]/25 p-12 text-center">
          <div className="absolute inset-0 bg-[radial-gradient(60%_100%_at_50%_0%,rgba(199,154,84,0.18),transparent)]" />
          <div className="relative">
            <div className="mx-auto mb-6 h-px w-24 bg-gradient-to-r from-transparent via-[#C79A54] to-transparent" />
            <h2 className={`${display.className} text-3xl sm:text-4xl font-semibold tracking-tight`}>Sua loja atendendo mesmo<br className="hidden sm:block" /> quando você não pode.</h2>
            <p className="text-zinc-400 mt-3 max-w-lg mx-auto">
              Cadastra a loja, liga o WhatsApp e vê o primeiro atendimento acontecer.
              No fim do mês, o relatório mostra se se pagou.
            </p>
            <Link href={cta} className="inline-flex items-center gap-1.5 mt-8 font-semibold bg-[#C79A54] text-[#16151A] hover:bg-[#E0B36A] rounded-full px-9 py-4 transition">
              {user ? 'Ir pro painel' : 'Criar minha conta'} →
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/5">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-zinc-500">
          <div className="flex items-center gap-2"><Logo small /><Wordmark className="text-zinc-300" /></div>
          <div className="flex items-center gap-5">
            <Link href="/login" className="hover:text-zinc-300 transition">Entrar</Link>
            <Link href="/termos" className="hover:text-zinc-300 transition">Termos</Link>
            <Link href="/privacidade" className="hover:text-zinc-300 transition">Privacidade</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}

/* Logo Terny — "t" dourado no ônix (Fio de Ouro) */
function Logo({ small }: { small?: boolean }) {
  const s = small ? 24 : 32
  return (
    <svg width={s} height={s} viewBox="0 0 32 32" fill="none" className="shadow-lg shadow-black/30 rounded-[9px]">
      <rect x="0.5" y="0.5" width="31" height="31" rx="9" fill="#141317" />
      <path d="M16 9 L16 23" stroke="#C79A54" strokeWidth="2.7" strokeLinecap="round" />
      <path d="M10.5 13 L21.5 13" stroke="#C79A54" strokeWidth="2.7" strokeLinecap="round" />
    </svg>
  )
}
