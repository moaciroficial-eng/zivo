# Banco de teste isolado + preview — estado e passo pronto

Complementa `docs/ambiente-teste.md` (faixa de aviso, trava de
ambiente, seed loja A/B). Conferido em **2026-12-26**:

- Existe **1 projeto** Supabase na conta: produção `zivo-projection`.
- O token do conector **não cria projeto** (`POST /v1/projects` → 403;
  também falta `organizations_read`). Ou seja: criar o banco de teste
  é um clique do Moacir no painel, ou ampliar o escopo do token.
- Preview da Vercel **segue compartilhando o banco de produção**
  (confirmado na Fase 3). Nada foi trocado nesta frente: trocar env
  sem o projeto de teste existir derrubaria o preview à toa.

## Custo exato das opções (conferido em 2026-12-26)

| Opção | Custo | Limites que importam |
|---|---|---|
| **2º projeto no Free** (`terny-teste`) | **US$ 0** | Free permite 2 projetos ativos; 500 MB; **pausa após ~1 semana sem atividade** (restaurar pelo painel); sem backup |
| Organização Pro, 1 projeto | US$ 25/mês | backup diário 7 dias, sem pausa |
| Organização Pro, produção + teste (2× Micro) | **US$ 35/mês** | idem, teste sempre no ar |
| PITR 7 dias (add-on, por projeto) | +US$ 100/mês | RPO ~2 min; fora do spend cap |

Recomendação: criar o `terny-teste` **grátis agora** (destrava preview
seguro e prova de isolamento), e decidir o Pro (US$ 25–35/mês) antes
do primeiro lojista externo, pelo backup — ver
`docs/operations/backup-recovery.md`. Nada foi comprado.

## Passo a passo (Moacir, ~5 min no painel)

1. Supabase → New project: nome **`terny-teste`**, região
   **sa-east-1**, senha forte guardada no cofre (nunca em chat/PR).
2. Avisar o ref do projeto novo (o ref é público, aparece na URL).
3. A Muse aplica, **só no teste**: `supabase/baseline/schema.sql`
   (54 tabelas, pós-Fase 5 — sem replayar migration antiga) + seed
   loja A/B fictício + `tests/db/isolamento.sql` (prova com 2 lojas).
4. Vercel → projeto `zivo` → Settings → Environment Variables:
   criar **somente no escopo Preview** (nunca Production):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY` do `terny-teste`; `WEBHOOK_SECRET` e
   `CRON_SECRET` novos só do teste. **Não** copiar valor de produção,
   **não** pôr `WHATSAPP_USER_ID`/`OWNER_PHONE`/`ANTHROPIC_API_KEY`
   no Preview (detalhe em `docs/ambiente-teste.md`).
5. Redeploy de um preview e conferir: faixa "Ambiente de teste",
   `npm run verificar-ambiente` OK, login com usuário fictício.
6. Desfazer = remover as variáveis do escopo Preview (a faixa
   vermelha volta) e/ou apagar o projeto `terny-teste`.

Enquanto o projeto não existe, a prova de isolamento roda no job
**banco** do CI (Postgres 17 descartável: stub + baseline +
`tests/db/isolamento.sql`) e foi executada localmente em 2026-12-26
com resultado **ISOLAMENTO OK** (baseline de 44 tabelas; a de 54
aguarda CI/teste).

## Legado Z-API / Evolution (correção do Moacir, 2026-12-26)

O atendimento hoje é **só a API oficial da Meta** (WhatsApp Cloud
API). Z-API e Evolution são **legado removível**, não fallback ativo:

- Código legado **já removido** (Fase 4, mergeado; grep na main só
  acha o teste de ausência). Restam as envs.
- **Envs aguardando remoção no painel** (conector Vercel não apaga
  env; passo exato em `deploy.md`): `EVOLUTION_API_KEY`,
  `EVOLUTION_API_URL`, `EVOLUTION_INSTANCE` (Production+Preview),
  `ZAPI_CLIENT_TOKEN`, `ZAPI_INSTANCE_ID`, `ZAPI_TOKEN`,
  `ZAPI_WEBHOOK_TOKEN` (Production). Conferido em 2026-12-26 só por
  nome/alvo, sem ler valores. Depois de apagar, conferir que o
  atendimento Meta segue respondendo.
- A rotação pendente do incidente C-04 é **só da credencial Meta**,
  aguardando janela combinada com o Moacir (pode derrubar o
  atendimento durante a troca). Token Z-API histórico no `raw` já foi
  expurgado na Fase 3 e não precisa rotação: o canal não é mais usado.
