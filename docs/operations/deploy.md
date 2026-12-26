# Deploy — runbook

Estado em 2026-12-26: repo `moaciroficial-eng/zivo`, produção na Vercel
(projeto `zivo`, plano **Hobby** confirmado) a partir da `main`;
domínio `clubemoca.com.br`. 5 crons em `vercel.json` (inteligencia 08h,
aniversarios 09h, inteligencia-v2 12h, mensagens-agendadas 12h,
billing-dunning 13h — todos UTC, 1×/dia, compatível com Hobby).

## Publicar código

1. Branch + PR pra `main`. Sem CI ativo ainda: rodar local
   `npm test`, `npx tsc --noEmit`, `npm run build` e registrar no PR.
2. Merge na `main` = deploy de produção automático na Vercel.
   **Preview compartilha o banco de produção** até o `terny-teste`
   existir: preview é pra olhar, não pra salvar teste.
3. Pós-deploy (2 min): `/login` 200; `/api/whatsapp/meta` responde
   (403 com token errado é o esperado); `/api/agente/whatsapp/pendentes`
   sem segredo = 401 (fail-closed); mandar mensagem de teste pro número
   da loja e ver o agente responder.
4. Rollback: Vercel → Deployments → deployment anterior → Promote.
   Código novo deve funcionar antes/depois de migration (fallback),
   como na Fase 4 — rollback de código não exige rollback de banco.

## Migration em produção

1. Migration **versionada no repo antes** (nome `AAAAMMDDNNNNNN_nome.sql`),
   com rollback descrito no cabeçalho.
2. Snapshot antes (`backup-recovery.md`): hoje não há backup automático.
3. Aplicar fora do pico da loja; conferir no catálogo (objetos, RLS,
   policies) e registrar em `supabase_migrations.schema_migrations`.
4. Conferir contagens (clientes/estoque/vendas/mensagens) antes/depois e
   o atendimento vivo (item 3 acima).

## Envs na Vercel

- Só nomes aqui, nunca valores. Presentes em Production (2026-12-26):
  Supabase (URL/anon/service role), `WEBHOOK_SECRET`, `CRON_SECRET`,
  `AGENTE_API_KEY`, Meta (`META_*`, `NEXT_PUBLIC_META_*`), Mercado Pago/
  fiscal (`FOCUS_NFE_TOKEN`), VAPID, `OWNER_PHONE`, `WHATSAPP_USER_ID`,
  `WHATSAPP_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY` (IA desligada por falta
  de crédito — ver `religacao-ia.md`).
- **Legadas aguardando remoção** (código não lê mais, provado por grep +
  teste de ausência): `ZAPI_WEBHOOK_TOKEN`, `ZAPI_CLIENT_TOKEN`,
  `ZAPI_TOKEN`, `ZAPI_INSTANCE_ID` (Production) e `EVOLUTION_INSTANCE`,
  `EVOLUTION_API_URL`, `EVOLUTION_API_KEY` (Production+Preview).
  O conector Vercel não tem operação de apagar env; remoção é no painel:
  Vercel → projeto `zivo` → Settings → Environment Variables → `...` de
  cada uma → Remove → confirmar. Depois, conferir atendimento Meta vivo.
  Remover env **não** exige redeploy pra parar de valer em runtime novo;
  o próximo deploy já nasce sem elas.
- Preview e Production hoje compartilham as envs do Supabase. Separação:
  `banco-teste-e-preview.md`.

## Limites do Hobby que importam

Uso comercial restrito pelos termos; cron no máximo 1×/dia; logs de
runtime retidos ~1h. Para vender: Vercel Pro US$ 20/mês (decisão do
Moacir, ver relatório de custos). Confirmar o 5º cron executando:
Vercel → projeto → Settings → Cron Jobs (ou logs de
`/api/cron/billing-dunning` após 13h UTC).
