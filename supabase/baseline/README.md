# Baseline de schema — retrato pós-Fase 5 (2026-12-26)

Gerada em **2026-12-26** (frente limpezas/docs) a partir dos catálogos de
produção (`zivo-projection`, ref `hpaiihfbrvldfxjueeaw`), somente leitura,
**sem dados e sem segredos**. Substitui a baseline do Bloco 0 (44 tabelas).

## Estado retratado (conferido no catálogo)

| Item | Valor |
|---|---|
| Tabelas `public` | **54** (608 colunas, RLS 54/54) |
| Policies | 74 em `public` + 15 em `storage.objects`; **0 para `anon`** |
| Constraints / índices extras | 170 (54 PK, 86 FK, 20 check, 10 unique) / 49 |
| Funções / triggers | 11 (todas SECURITY DEFINER) / 3 |
| Buckets | `biblioteca` público 50 MB; `certificados` privado; `conversas` privado 50 MB com allowlist de mime |
| Migrations registradas | **20** (última `20261226000006_fase4_rls_segredos_storage`) |
| Linhas em produção (agregado) | 9.662 |

Tabelas sem policy (deny-all intencional, só `service_role`):
`admin_audit_logs`, `agente_auditoria`, `agente_venda_rascunhos`,
`app_erros`, `loja_segredos`, `rate_limit_buckets`.

## Como reconstruir um banco novo (teste)

Num projeto Supabase **novo e vazio** (ou Postgres local com
`tests/db/stub-supabase.sql` antes):

```bash
psql "$DATABASE_URL_DO_TESTE" -v ON_ERROR_STOP=1 -f tests/db/stub-supabase.sql # só local
psql "$DATABASE_URL_DO_TESTE" -v ON_ERROR_STOP=1 -f supabase/baseline/schema.sql
psql "$DATABASE_URL_DO_TESTE" -v ON_ERROR_STOP=1 -f tests/db/isolamento.sql
```

- Depois da baseline, aplicar **só migrations posteriores a
  `20261226000006`**. Não replayar as antigas (o estado delas já está aqui;
  replay recria drift, ex.: policies de storage piores).
- **Nunca aplicar `schema.sql` em produção** (falha de propósito).
- Com Supabase CLI no teste: `supabase migration repair --status applied`
  nas ≤ `20261226000006`, ou não usar `db push` nele.

## Drift restante (documentado, não corrigido nesta frente)

1. **Policies duplicadas**: `alertas_estoque` e `metas` têm 2 policies
   `ALL` idênticas (drift do Bloco 0 + Fase 4); `relatorios_semanais` tem
   `SELECT` (membership) + `ALL` (dono) sobrepostas. Inofensivo (OR), limpar
   em migration futura com teste de isolamento.
2. **`loja_config.whatsapp_provider` default `'zapi'`** — resíduo legado;
   a única loja está `meta` e o código grava `meta`, mas loja nova criada
   só pelo banco nasceria `zapi`. Correção = migration
   `alter table ... alter column whatsapp_provider set default 'meta'`
   (grátis, mas é DDL em produção: fora desta frente, fazer com snapshot).
3. Repo tem ~73 arquivos de migration e produção registra 20: o registro
   não conta a história antiga (aplicadas via painel). A baseline é a
   fonte de reconstrução; regra daqui pra frente: **migration versionada
   no repo antes de produção, e registrada ao aplicar**.
4. 4 tabelas antigas sem `CREATE TABLE` em migration
   (`agente_sugestoes`, `aniversario_cupons`, `chat_ia_mensagens`,
   `inteligencia_acoes`) — cobertas pela baseline.
5. Grants amplos para `anon`/`authenticated` em 47 tabelas: a barreira é
   o RLS (0 policies anon). Não afrouxar policy sem revisar grant.

## Prova

Gerador idêntico ao do Bloco 0 (provado em Postgres local + restore em
2026-12-26). Nesta frente a prova local **não reexecutou**: o Postgres
embutido do ambiente perdeu uma lib (`libpq` ausente). Contagens do
arquivo conferem com o catálogo (54 `create table`, 89 `create policy`).
A prova definitiva roda no job **banco** do CI
(`docs/operations/ci-pendente.md`) e ao criar o `terny-teste`.
