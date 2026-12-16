# Banco de teste separado — plano e passo a passo

Primeiro item pra abrir o Terny pra outras lojas: parar de testar no banco
da Moca.us. Hoje **preview e produção compartilham o mesmo Supabase**
(projeto `zivo-projection`, ref `hpaiihfbrvldfxjueeaw`, região sa-east-1 —
o ref é público, aparece nas URLs das fotos). Ou seja: salvar qualquer
coisa num preview hoje é salvar no banco real da loja.

## O que já entrou (esta branch)

Sem tocar produção, sem criar projeto novo, sem mexer em variável da Vercel:

1. **`lib/ambiente.ts`** — classificador puro: dado `VERCEL_ENV`/`NODE_ENV` e
   a URL do Supabase configurada, diz o ambiente
   (`producao` | `preview` | `desenvolvimento`), o banco
   (`producao` | `teste` | `desconhecido`) e sinaliza o perigo
   preview + banco de produção.
2. **Faixa de aviso no app** (`app/components/FaixaAmbiente.tsx`, ligada no
   `app/layout.tsx`):
   - preview/desenvolvimento com banco de produção → faixa **vermelha**:
     "PREVIEW usando banco de PRODUÇÃO — não salvar testes aqui";
   - banco de teste → faixa discreta "Ambiente de teste";
   - **produção → nenhuma faixa** (cliente da loja e clube público não veem
     nada diferente).
3. **`scripts/verificar-ambiente.mjs`** (`npm run verificar-ambiente`) —
   trava de conferência: imprime ambiente + host do Supabase e quais
   variáveis obrigatórias estão presentes (só nomes, nunca valores), e sai
   com erro se preview apontar pro banco de produção ou faltar variável
   obrigatória do teste. **Não roda no build** de propósito: hoje o preview
   ainda aponta pra produção e precisa ficar verde com a faixa vermelha; a
   trava é pra depois da troca das variáveis.
4. **`tests/ambiente.test.mts`** — testes do classificador (preview+produção
   = perigo, preview+teste = ok, produção sem faixa, URL inválida/ausente =
   desconhecido), incluídos no `npm test`.

## Próximo passo (depende de aprovação do Moacir)

Criar o projeto de teste e apontar **só o Preview** da Vercel pra ele.
Nada disso foi feito ainda. Ordem exata:

### 1. Criar o projeto Supabase de teste

- Nome: **`terny-teste`**, região **sa-east-1** (mesma da produção).
- Antes de criar, confirmar custo: projeto novo pode sair do plano gratuito
  dependendo do que já existe na conta — só criar com o custo aprovado.
- A senha do banco vai direto pro cofre de senhas. Nunca colar chave/senha
  em chat, código, PR ou documento.

### 2. Aplicar as migrations do zero, registrando o resultado

- São **67 arquivos** em `supabase/migrations/`, aplicados **na ordem do
  nome** (cronológica), do `20260530_initial.sql` até o mais recente.
- Aplicar no projeto `terny-teste` (SQL Editor do painel, um por um, ou
  Supabase CLI linkado **ao projeto de teste**).
- ⚠️ Cuidado: `supabase/config.toml` no repo está com
  `project_id = "hpaiihfbrvldfxjueeaw"` (produção). Antes de qualquer
  comando de CLI, conferir o ref do projeto linkado é o **de teste**;
  nunca rodar `db push` sem essa conferência. Não commitar config apontando
  pro teste sem decidir isso em branch própria.
- **Registrar numa tabela** (neste doc ou no PR da vez) cada migration:
  rodou do zero? erro? qual? Migration que não roda do zero é **achado**:
  anotar e corrigir com migration nova em branch separada — nunca editar
  migration antiga que já rodou em produção, e nunca aplicar nada em
  produção sem aprovação.
- Conferir no fim: tabelas criadas, RLS ligado onde deve, policies presentes.

### 3. Buckets de storage

- A migration `20260714000001_biblioteca_storage.sql` já cria o bucket
  **`biblioteca`** (público) e as policies dele — conferir se rodou.
- Conferir no painel do projeto de **produção** a lista completa de buckets
  existentes e replicar no teste **só os nomes e policies** (sem copiar
  foto/dado nenhum). Bucket que existe em produção sem migration é achado:
  anotar e criar a migration que falta, em branch separada.

### 4. Variáveis só no escopo Preview da Vercel

Configurar **somente no escopo Preview** (nunca Production, nunca
Production+Preview). Valores vêm do projeto `terny-teste` ou são gerados
novos só pro teste — **não copiar valor de produção**:

| Variável | De onde vem o valor | Observação |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL do projeto `terny-teste` | é ela que a faixa/script conferem |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key do `terny-teste` | |
| `SUPABASE_SERVICE_ROLE_KEY` | service role do `terny-teste` | só servidor |
| `NEXT_PUBLIC_APP_URL` | URL do preview | conferir se o código espera URL estável; preview muda por branch — definir o valor com o Moacir |
| `MP_ACCESS_TOKEN` | credencial **de teste** do Mercado Pago | nunca o token real de cobrança |
| `BILLING_ENFORCE` | definir com o Moacir | testar cobrança ligada sem cobrar ninguém de verdade |
| `WEBHOOK_SECRET` | gerar novo, só pro teste | não reutilizar o de produção |
| `ZAPI_WEBHOOK_TOKEN` | gerar novo, só pro teste | idem |
| `META_APP_SECRET` | segredo do app Meta de teste | se não houver app de teste, deixar fora e não testar WhatsApp/Meta no preview |

E garantir o que **não** pode estar no Preview:

- **Sem** `WHATSAPP_USER_ID` e **sem** `OWNER_PHONE` da Moca.us — preview
  não pode falar com cliente real nem mandar aviso pro dono como se fosse
  produção. (Se essas variáveis hoje estiverem no escopo
  Production+Preview, tirar o Preview do escopo delas é parte deste passo,
  com aprovação.)
- **Fallback desligado**: `WHATSAPP_FALLBACK_LOJA_ORIGINAL` ausente ou `0`.
- **Sem** `ANTHROPIC_API_KEY`: a IA interna fica desligada no teste, sem
  gastar crédito.
- Crons do `vercel.json` só rodam em produção na Vercel — preview não
  dispara cron; não precisa mexer.

### 5. Trava anti-produção antes de cada sessão de teste

Antes de salvar qualquer coisa num preview:

1. Abrir o preview e conferir a faixa no topo: tem que ser a discreta
   **"Ambiente de teste"**. Faixa vermelha = parar, não salvar nada.
2. Rodar a conferência com as variáveis do preview:
   `vercel env run -e preview -- node scripts/verificar-ambiente.mjs`
   Tem que terminar com "OK: ambiente de teste apontando pra banco de
   teste." Qualquer `ERRO:` = não testar até corrigir.

### 6. Seed de teste: loja A e loja B

Com o banco de teste no ar, criar dados **fictícios** (nada copiado da
Moca.us):

- Dois usuários/lojas de teste (loja A e loja B), com login só de teste.
- Em cada loja: alguns produtos com foto de teste, tamanhos e estoque,
  2–3 clientes fictícios, uma venda e um crediário de exemplo.
- Checklist de aceite do isolamento:
  - logado na loja A, não aparece produto/cliente/venda da loja B (e o
    contrário);
  - criar/editar/apagar na loja A não mexe em nada da loja B;
  - clube público da loja A não mostra produto da loja B;
  - foto enviada no teste cai no bucket do projeto de teste (URL com o ref
    novo, não o de produção).

### 7. Como desfazer

- Remover as variáveis do escopo Preview na Vercel (ou voltar o escopo
  antigo): o preview volta a apontar pra produção e a faixa vermelha volta
  a aparecer — é o sinal de que desfez.
- Apagar o projeto `terny-teste` no Supabase quando não precisar mais.
- Produção não é tocada em nenhum passo, então não há o que desfazer nela.

## Regras que valem durante todo o processo

- Setor por setor, branch separada, preview verde, produção só com
  aprovação do Moacir.
- Nenhuma chave/token/senha em código, documento, PR ou chat — só nomes de
  variáveis.
- Nada de gastar (projeto pago, crédito de IA, anúncio) sem aprovação.
