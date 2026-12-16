# Banco de teste separado — execução (Setor 3)

Complementa `docs/ambiente-teste.md` (PR #17). Estado conferido em 2026-12-16,
**sem criar projeto, sem tocar produção e sem gastar**:

## O que foi conferido (somente leitura)

- Supabase (Management API): **1 projeto ativo** visível ao conector —
  `zivo-projection` (produção, sa-east-1, `ACTIVE_HEALTHY`, banco ~24 MB).
  O projeto pausado citado (`moaciroficial-eng's Project`, us-east-1) **não
  aparece** na lista do conector: ou está em outra organização/conta, ou o
  token do conector não o alcança.
- O token do conector **não tem** `organizations_read` (403 em
  `/v1/organizations` e no endpoint de entitlements). Logo, **não dá para
  confirmar o plano da organização nem criar projeto pela API** com esse
  token (criar exige `organization_projects_create`).
- Produção: 44 tabelas públicas, **todas com RLS ligado e coluna `user_id`**;
  buckets `biblioteca` (público) e `certificados` (privado). Nenhum addon de
  compute selecionado no projeto de produção (indício de plano Free/Nano,
  **não é prova** do plano da organização).
- Migrations no repo: **68 arquivos** em `supabase/migrations/`
  (de `20260530_initial.sql` a `20261216000004_isolamento_storage_biblioteca.sql`).
- Vercel, projeto `zivo` (só nomes/escopos, sem valores): hoje **Preview
  compartilha com Production** `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
  `ANTHROPIC_API_KEY`, `META_*`, `EVOLUTION_*`, `AGENTE_API_KEY` e
  `WHATSAPP_WEBHOOK_SECRET`. `WHATSAPP_USER_ID` e `WEBHOOK_SECRET` têm
  entradas separadas de Preview (valor não conferido). `OWNER_PHONE`,
  `CRON_SECRET`, `FOCUS_NFE_TOKEN` e `ZAPI_*` são só Production.
  Não existem `MP_ACCESS_TOKEN`, `BILLING_ENFORCE`, `NEXT_PUBLIC_APP_URL`
  nem `WHATSAPP_FALLBACK_LOJA_ORIGINAL` na Vercel hoje.

## Custo — decisão exata que falta do Moacir

Preço oficial do Supabase (supabase.com/pricing, conferido 2026-12-16):

- **Plano Free: US$ 0**, até **2 projetos ativos** (pausado não conta),
  500 MB de banco, pausa após ~1 semana sem atividade.
- **Plano Pro: US$ 25/mês por organização**, inclui US$ 10 de crédito de
  compute (1 projeto Micro); **cada projeto extra ≈ +US$ 10/mês**
  (Micro, cobrado por hora). Org Pro com 2 projetos Micro = US$ 35/mês.

Portanto:

| Cenário | Custo do `terny-teste` |
|---|---|
| Organização atual é **Free** e há 1 ativo (produção) | **US$ 0** — é o 2º projeto ativo |
| Organização atual é **Pro** | **≈ +US$ 10/mês** enquanto o projeto de teste existir |
| Reusar o projeto pausado (us-east-1) | US$ 0 se Free e virar o 2º ativo; mas conteúdo desconhecido, região longe e exigiria apagar tudo antes — **não recomendado** sem antes olhar o que tem dentro |

**Parei antes de criar** porque (1) o plano da organização não é
confirmável pelo conector e (2) o token não cria projeto. Decisão pedida:

> Moacir: no painel do Supabase, a organização do `zivo-projection` está
> como **Free** ou **Pro**? Se **Free**: aprova criar `terny-teste`
> (sa-east-1, US$ 0, pausa se ficar 1 semana parado — é só restaurar)?
> Se **Pro**: aprova **+US$ 10/mês** pelo projeto de teste, ou prefere
> criar uma organização Free separada só pro teste (US$ 0, mas o limite de
> 2 projetos ativos conta por dono/admin em todas as organizações)?

Com o "sim" + plano confirmado, a execução abaixo roda sem nova decisão
de custo. A senha do banco e as chaves vão direto pro cofre/Vercel —
nunca em chat, código, PR ou documento.

## Execução depois do sim (ordem exata)

### 1. Criar o projeto
`terny-teste`, região sa-east-1, na organização aprovada. Anotar o **ref**
(público) neste doc. Senha do banco → cofre.

### 2. Migrations do zero, com registro
```bash
SUPABASE_ACCESS_TOKEN=... TESTE_SUPABASE_REF=<ref-do-teste> \
  node scripts/aplicar-migrations-teste.mjs
```
O script recusa o ref de produção, aplica os 68 arquivos em ordem de nome
via Management API e grava `migrations-teste-resultado.json` (arquivo,
ok/erro, mensagem). Migration que não roda do zero = achado: corrigir com
**migration nova em branch**, nunca editar a antiga, nunca aplicar em
produção sem aprovação. Atenção à ordem lexicográfica real do CLI
(ex.: `20260603_saude_financeira.sql` roda depois de
`20260603000001_whatsapp.sql`).

### 3. Buckets e conferência estrutural
Migrations devem criar `biblioteca` (público) e as policies; conferir se
`certificados` (privado) nasce de migration — se em produção ele existe
sem migration, é achado e entra migration nova em branch. Depois, no
banco de **teste**: tabelas sem RLS (esperado: nenhuma), policies por
tabela, policies de `storage.objects`, buckets e `public` de cada um
(consultas no Apêndice A do plano de testes).

### 4. Variáveis só no escopo Preview da Vercel
Separar o que hoje é Production+Preview. Preview passa a ter, **só dele**:
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY` (do `terny-teste`), `WEBHOOK_SECRET` novo,
`WHATSAPP_WEBHOOK_SECRET` novo, `VAPID_PRIVATE_KEY` próprio (já é
separado). **Remover do Preview**: `ANTHROPIC_API_KEY` (IA desligada, sem
gasto), `META_*` e `EVOLUTION_*` reais (sem app/número de teste, WhatsApp
não se testa no preview), `AGENTE_API_KEY` de produção,
`WHATSAPP_USER_ID` (nenhum valor da Moca.us). Production não muda em nada.
Conferir com `scripts/verificar-ambiente.mjs` (faixa "Ambiente de teste").

### 5. Seed loja A / loja B + prova de isolamento
Criar 2 usuários de teste pelo cadastro real do preview (ou Auth Admin do
projeto de teste), com marcadores colidentes de propósito (mesmo nome de
produto/cliente/telefone, preços R$ 111,11 × R$ 222,22, produto exclusivo
de cada loja com foto). Rodar:
```bash
TESTE_SUPABASE_URL=https://<ref-do-teste>.supabase.co \
TESTE_SUPABASE_ANON_KEY=... \
TESTE_LOJA_A_EMAIL=... TESTE_LOJA_A_SENHA=... \
TESTE_LOJA_B_EMAIL=... TESTE_LOJA_B_SENHA=... \
  node scripts/prova-isolamento.mjs
```
O script recusa a URL de produção, loga como A e B e testa, item a item:
leitura cruzada em todas as tabelas com `user_id` (estoque, clientes,
vendas, crediário/parcelas, whatsapp_contatos/mensagens, ofertas,
biblioteca_fotos, loja_config, assinaturas, caixas, clube_*…), escrita
cruzada (update/delete/insert com `user_id` alheio), autoativação de
assinatura, e storage (listar/apagar foto da outra loja no bucket
`biblioteca`, ler `certificados` alheio). Sai com código ≠ 0 se qualquer
item vazar. WhatsApp/venda/crediário pela **tela e API do preview**
seguem o checklist ISO-10…ISO-61 do plano de testes (o script prova a
camada banco/RLS/storage; a camada rota `service_role` só se prova
chamando as rotas logado como A com IDs de B).

### 6. Desfazer
Remover variáveis Preview → faixa vermelha volta (sinal de que desfez).
Apagar/pausar `terny-teste` quando não precisar (pausado não conta no
limite Free nem cobra compute).

## Regras
- Nada mergeado sem aprovação do Moacir; preview parado até lá.
- Nenhum segredo em chat/código/doc/PR — só nomes de variáveis e refs.
- Produção intocada: nenhuma escrita foi feita nela neste setor
  (só leituras de estrutura: tabelas, RLS, buckets, escopos de variável).
