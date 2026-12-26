# Baseline de schema — reconciliação migrations × produção

Gerada em **2026-12-26** (Bloco 0 — governança) a partir dos catálogos do
Supabase de produção (`zivo-projection`, ref `hpaiihfbrvldfxjueeaw`),
somente leitura, **sem dados e sem segredos**. Arquivo: `schema.sql`
nesta pasta.

## O drift encontrado (conferido em 2026-12-26)

| Item | Repo | Produção |
|---|---|---|
| Arquivos em `supabase/migrations/` | 70 | — |
| Migrations registradas como aplicadas (`supabase_migrations.schema_migrations`) | — | **16** (20260530 → 20260617000001, depois 20261111000001, 20261116000000, 20261117000000) |
| Tabelas `public` | — | **44** (556 colunas, RLS em 44/44) |
| Tabelas sem `CREATE TABLE` em nenhuma migration do repo | **4**: `agente_sugestoes`, `aniversario_cupons`, `chat_ia_mensagens`, `inteligencia_acoes` | existem e são usadas |
| Policies `public` / `storage.objects` | — | 45 / 8 |
| Tabelas com RLS e **nenhuma** policy | migration `20260812000003` criaria 2 | 5: `agente_auditoria`, `agente_venda_rascunhos`, `app_erros` (intencional, só service_role) + **`alertas_estoque`, `relatorios_semanais`** (drift) |
| `contato_insights` | unique só em `contato_id` | código faz upsert `onConflict: 'user_id,cliente_id'` → falha em runtime |
| Funções `public` | — | 5, todas `SECURITY DEFINER`; `recalcular_saldo_credito` sem `search_path` fixo |

Conclusão do diagnóstico (Fase 1, §2): **o banco não era reconstruível
pelo repo**. A maioria das migrations foi aplicada fora do fluxo
(SQL Editor/dashboard) sem registro, então replay das 70 migrations do
zero **não** é o caminho: algumas falhariam, outras recriariam estado
antigo (ex.: policies de storage piores que as de produção).

## Como reconstruir um banco novo (teste)

Num projeto Supabase **novo e vazio** (ou Postgres local com
`tests/db/stub-supabase.sql` antes):

```bash
psql "$DATABASE_URL_DO_TESTE" -v ON_ERROR_STOP=1 -f supabase/baseline/schema.sql
psql "$DATABASE_URL_DO_TESTE" -v ON_ERROR_STOP=1 -f supabase/migrations/20261226000002_bloco0_governanca_drift.sql
psql "$DATABASE_URL_DO_TESTE" -v ON_ERROR_STOP=1 -f tests/db/isolamento.sql   # prova 2 lojas
```

- **Não** replayar as migrations antigas (≤ 20261226000001) num banco
  que recebeu a baseline: o estado delas já está retratado aqui.
- Migrations **novas** (depois de 20261226000002) aplicam normalmente
  nos dois bancos, sempre versionadas no repo antes de produção.
- **Nunca aplicar `schema.sql` em produção**: os objetos já existem e
  o arquivo falha de propósito (sem `IF NOT EXISTS` nas tabelas).
- Se usar Supabase CLI no projeto de teste, registrar as migrations
  antigas como aplicadas (`supabase migration repair --status applied`)
  ou simplesmente não usar `db push` nele; o que vale é baseline +
  migrations novas, nesta ordem.

## Correções de drift (migration 20261226000002)

Pronta no repo, **não aplicada em produção por esta frente** — o
coordenador aplica após o merge, com snapshot antes
(`docs/operations/backup-recovery.md`). Rollback:
`rollback-20261226000002.sql` nesta pasta.

1. Policies `user_own_alertas` / `user_own_relatorios`
   (`auth.uid() = user_id`, padrão da casa).
2. Unique `(user_id, cliente_id)` em `contato_insights` — conferido
   em produção (agregado): 105 linhas, 79 com `cliente_id`, **zero**
   duplicadas; sem dedupe necessário.
3. `search_path` fixo em `recalcular_saldo_credito()`.

## Prova executada (2026-12-26)

Postgres local descartável (16.2; produção é 17.6 — a baseline guarda
o grant `MAINTAIN`, que só existe no 17+, atrás de checagem de versão):

- stub + baseline + drift + `tests/db/isolamento.sql` → **ISOLAMENTO OK**
- contagens: **44 tabelas, 556 colunas, RLS 44/44, 47 policies public**
  (45 da baseline + 2 do drift), **8 policies storage**
- `pg_dump` do schema + restore em banco novo → mesmas contagens e
  isolamento verde de novo (detalhe no runbook de backup)
- o job **banco** do CI repete isso a cada PR em Postgres 17

## Regenerar a baseline

Quando o schema de produção mudar por migration nova, a baseline
**não** precisa ser regerada a cada vez: ela é o retrato de
2026-12-26 + migrations posteriores. Regerar só num novo marco de
governança, repetindo a extração de catálogos (tabelas, colunas,
constraints, índices, policies, grants, funções, triggers, buckets)
e a prova local completa antes de commitar.
