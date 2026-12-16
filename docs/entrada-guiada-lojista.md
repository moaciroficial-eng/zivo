# Entrada guiada do lojista (onboarding)

Setor 2 do fechamento do Terny, 16/12/2026. Loja familiar pequena/média,
cidade pequena, inteligência dentro do Terny: **o lojista não cria conta em
outro serviço, não conecta chave, não cola credencial** (exceto o login da
própria conta Meta no passo do WhatsApp, que só ele pode fazer).

## Como era (auditoria)

- **Cadastro (`/signup`)**: só nome da loja, e-mail e senha. Sem escolha de
  plano, sem nome/WhatsApp do dono. Se a confirmação de e-mail estivesse
  ligada, a pessoa era mandada pra tela logada sem sessão e caía de volta na
  página inicial sem entender nada. O link "Entrar" apontava pra `/`
  (landing/Clube), não pro `/login`.
- **Primeiro acesso (`/onboarding`)**: 3 passos (nome, endereço, horário),
  salvando só no fim. Atualizar a página perdia tudo; não pré-preenchia o
  nome já dado no cadastro; sem plano/trial, sem produtos, sem WhatsApp,
  sem Pix, sem checklist. Sem usuário, mandava pra `/`.
- **Login**: sempre caía no painel, mesmo com a entrada pela metade — o
  lojista novo via um dashboard vazio e nunca mais era chamado de volta.
- **Planos**: Essencial/Pro existiam na assinatura (preço antigo), mas a
  escolha não fazia parte da entrada; o trial de 14 dias não era explicado.
- **WhatsApp/Pix**: só em Configurações, tela técnica (IDs, token manual),
  sem passo guiado nem checklist do que só o lojista faz.
- Cadastro/login/onboarding apareciam **com o menu do painel** em volta.

## Como ficou

Um passo por vez, em português simples, com barra de progresso e voltar:

1. **Plano** — Essencial R$ 149/mês ou Pro R$ 249/mês, 14 dias grátis sem
   cartão, "você confirma antes de pagar". A escolha grava em `assinaturas`
   (status continua `trial`); quem já paga nunca é rebaixado pela tela.
2. **Sua loja** — nome, cidade/UF, endereço, horário e WhatsApp do dono
   (avisos). Salva em `loja_config` ao continuar.
3. **Produtos** — mostra quantos produtos existem de verdade, botão pra
   cadastrar o primeiro com foto (`/estoque/novo`), "já cadastrei — conferir"
   relê o estoque. Sem produto, só avança como **pulado** (pendência).
4. **WhatsApp** — estado honesto (ver abaixo), checklist do que só o
   lojista faz, botão oficial de conexão quando habilitado, ou "conectar
   depois" como pendência. Nunca marca conectado sem provider Meta +
   número + token no banco.
5. **Pix** — tipo, chave e nome do recebedor com validação por tipo
   (CNPJ 14 dígitos, CPF 11, telefone com DDD, e-mail, aleatória) e o aviso
   de conferir o nome do recebedor. Se as colunas Pix ainda não existirem
   no servidor, a tela diz que não salvou — não finge sucesso.
6. **Pronto** — checklist por fato (não por clique): feito / pendente /
   "só você consegue", com link pra resolver cada pendência. Dá pra entrar
   mesmo com pendência, sem marcar nada como pronto sem estar.

**Progresso retomável**: passo atual, concluídos, pulados, plano e rascunho
leve ficam em `onboarding_progresso` (migration
`20261216000006_entrada_guiada_lojista.sql`, **não aplicada** — aguarda
aprovação). Enquanto a migration não entra, o progresso salva no aparelho
do lojista e a tela avisa isso. O login manda de volta pra entrada quem tem
progresso começado e não concluído; loja antiga sem linha de progresso
(Moca.us) vai direto pro painel, como sempre. Clube VIP e `/login` não
mudaram de endereço.

**Cadastro**: ganhou seu nome, WhatsApp do dono e a escolha do plano
(149/249) já na criação da conta; conta criada sem sessão (confirmação de
e-mail) mostra o aviso certo em vez de jogar a pessoa pra fora; e-mail já
cadastrado é dito com todas as letras. "Entrar" agora vai pro `/login`.

## Bloqueio honesto: WhatsApp de outra loja

O botão de conexão automática (Embedded Signup da Meta) já existe no código
(`MetaEmbeddedSignup` + `/api/whatsapp/meta/embedded-signup`: troca o code,
registra o número, assina webhook, clona templates, salva na loja). Pra ele
funcionar pra **outras** lojas, o Terny precisa ser aprovado pela Meta como
provedor de tecnologia (Tech Provider), o que exige, do lado do Moacir:

1. Verificação da empresa do Terny na Meta (Business Verification) —
   documentos batendo com o portfólio empresarial.
2. App Review com **acesso avançado** a `whatsapp_business_messaging` e
   `whatsapp_business_management` (vídeos demonstrando envio e criação de
   template em nome de cliente).
3. Configuração do Embedded Signup no app (gera o `config_id` que vai em
   `NEXT_PUBLIC_META_CONFIG_ID`, junto do `NEXT_PUBLIC_META_APP_ID`).

Sem isso, chamadas em contas que não são do próprio Moacir são recusadas
pela Meta. Por isso a tela tem três estados honestos: **conectado**,
**não conectado** (botão oficial aparece) e **conexão automática ainda não
liberada** (sem as variáveis no servidor: explica que não é erro do
lojista, oferece Configurações e deixa seguir com a pendência no checklist).

Do lado do lojista, mesmo com tudo aprovado, só ele consegue: entrar com a
conta Meta da loja, confirmar o número com o código da Meta, enviar
documento se a Meta pedir verificação da empresa dele e cadastrar a forma
de pagamento das conversas. A tela lista isso antes do botão e manda
conferir na janela da Meta o que acontece com o número (o Terny não promete
manter o aplicativo comum no mesmo número). Templates clonados ainda passam
por aprovação da Meta em cada loja.

## Teste no celular sem salvar no banco real

Preview e produção compartilham o banco (faixa vermelha). Por isso, em
preview com banco de produção a entrada guiada abre em **demonstração**:
banner avisando, dados fictícios em branco, nenhum botão salva nada (plano,
loja e Pix são só preenchimento), WhatsApp aparece como não liberado e o
progresso fica só no aparelho. Roteiro: abrir o link do preview → entrar com
o login normal → abrir `/onboarding` → passar pelos 6 passos → no fim,
"Reiniciar demonstração" pra ver de novo. Nada disso toca a Moca.us.

Em produção (depois de aprovar e aplicar a migration 06), o mesmo caminho
salva de verdade e o login retoma onde o lojista parou.

## Arquivos

- `lib/onboarding.ts` — lógica pura (passos, planos 149/249, progresso,
  validações, estado do WhatsApp, checklist) + `tests/onboarding.test.mts`.
- `app/onboarding/page.tsx` (servidor: auth, fatos da loja, modo
  demonstração) e `app/onboarding/OnboardingClient.tsx` (os 6 passos).
- `app/signup/page.tsx` e `app/actions/auth.ts` — cadastro com plano e
  confirmação de e-mail honesta; login retomando a entrada.
- `app/components/AppShell.tsx` — cadastro/login/entrada sem menu do painel.
- `supabase/migrations/20261216000006_entrada_guiada_lojista.sql` — tabela
  de progresso com RLS por dono. **Não aplicada.**
