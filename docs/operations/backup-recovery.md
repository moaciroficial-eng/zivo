# Backup e recuperação — runbook

Estado conferido em **2026-12-26** via Management API do Supabase
(somente leitura, sem valores de segredo); atualizado na frente
limpezas/docs (pós-Fase 5):

- Projeto de produção `zivo-projection` (ref `hpaiihfbrvldfxjueeaw`),
  região `sa-east-1`, Postgres 17.6, status `ACTIVE_HEALTHY`.
- `GET /v1/projects/{ref}/database/backups` → **`backups: []`,
  `pitr_enabled: false`, `walg_enabled: true`**.
- Leitura honesta: **hoje não há backup diário restaurável nem PITR**.
  É o comportamento do plano **Free** do Supabase (sem backups
  automáticos). O plano da organização não pôde ser lido pela API com
  o token atual (403, falta `organizations_read`) — confirmar no
  painel, mas a lista vazia já diz o essencial.
- Tamanho atual: **54 tabelas, 9.662 linhas** no total (maior:
  `whatsapp_mensagens` 4.571). Banco pequeno: backup lógico é rápido
  e barato de guardar. Baseline atual: `supabase/baseline/schema.sql`
  (54 tabelas, pós-Fase 5).

## RPO / RTO honestos (hoje)

| | Hoje | Com Pro (US$ 25/mês) | Com Pro + PITR 7d (+US$ 100/mês) |
|---|---|---|---|
| Backup automático | **nenhum** | diário, retido 7 dias | contínuo (WAL ~2 min), retido 7 dias |
| RPO (perda máxima) | desde o último backup manual | até 24 h | ~2 min |
| RTO (volta) | manual, horas | restore pelo painel | restore p/ ponto no tempo |
| Pausa por inatividade | projeto free pausa após ~1 semana sem atividade | não pausa | não pausa |

Preços conferidos em 2026-12-26 em páginas que citam a tabela oficial
do Supabase (dez/2026): Free US$ 0 (2 projetos ativos, 500 MB, sem
backup, pausa após 1 semana); Pro a partir de US$ 25/mês por
organização (inclui US$ 10 de crédito de compute = 1 projeto Micro;
2º projeto Micro ≈ +US$ 10/mês → US$ 35/mês com teste); PITR
US$ 100/mês por bloco de 7 dias de retenção, fora do spend cap.
**Decisão de gasto é do Moacir** — nada foi comprado.

## Backup lógico manual (antes de qualquer DDL em produção)

DDL em produção = qualquer migration (preview compartilha o banco).
Antes de aplicar, sempre:

```bash
# 1) Schema (versionável, sem dados): a baseline já cobre o retrato;
#    para o estado do dia, pg_dump --schema-only
pg_dump "$DATABASE_URL_PRODUCAO" --schema=public --schema-only \
  --no-owner -f backup-schema-AAAA-MM-DD.sql

# 2) Dados (NUNCA versionar: tem dado pessoal e segredo de loja)
pg_dump "$DATABASE_URL_PRODUCAO" --schema=public --data-only \
  --no-owner -f backup-dados-AAAA-MM-DD.sql
# guardar fora do repo, cifrado, com acesso só do dono.
```

A URL de conexão (com senha) vem do painel do Supabase e **não** vai
para chat, commit, PR ou log. Storage (`biblioteca`/`certificados`)
não entra no `pg_dump`: arquivos se copiam pela API de storage ou
ficam cobertos só pelo backup da plataforma (hoje: nenhum) — anotar
como risco até o Pro.

## Restore testado (prova de 2026-12-26)

Em Postgres local descartável, sem tocar produção:

1. stub Supabase + baseline do Bloco 0 + migration de drift
   → 44 tabelas, 556 colunas, RLS 44/44, 47 policies public, 8 storage
   (baseline nova de 54 tabelas: prova no CI/`terny-teste`, ver
   `supabase/baseline/README.md`);
2. `pg_dump --schema=public --schema-only --no-owner` (117 KB);
3. restore em banco novo (stub + dump sem a linha `CREATE SCHEMA` +
   policies/buckets de storage da baseline) → **mesmas contagens**;
4. `tests/db/isolamento.sql` verde nos dois bancos (**ISOLAMENTO OK**).

Armadilhas aprendidas: dump com `--no-privileges` restaura sem grants
e quebra o acesso via RLS (manter ACLs, só `--no-owner`); dump do
schema `storage` conflita com o que a plataforma gerencia (storage
vem da baseline/painel, não do dump).

## Procedimento de recuperação (incidente)

1. Parar escrita: pausar crons/atendimento se o dado estiver sendo
   corrompido (decisão do Moacir; WhatsApp oficial Meta é o canal).
2. Criar projeto Supabase novo (não restaurar por cima sem snapshot
   do estado quebrado — ele pode ser a única cópia de algo).
3. Aplicar baseline + migrations posteriores, ou o dump de schema.
4. Restaurar dados do backup lógico mais recente; conferir contagens
   por tabela contra o manifesto do backup.
5. Recriar buckets/policies de storage (baseline) e recopiar arquivos.
6. Apontar envs da Vercel (Production) pro projeto novo, redeploy,
   conferir login, clube, webhook Meta e uma venda de teste.
7. Rotacionar segredos que estavam no banco restaurado se houve
   vazamento (credencial Meta: janela combinada com o Moacir).

## O que falta (decisão/custo)

- **Pro US$ 25/mês**: backup diário 7 dias + sem pausa + projeto de
  teste sem custo extra de pausa (2º Micro +US$ 10/mês). Recomendado
  antes do primeiro lojista externo.
- **PITR +US$ 100/mês**: só quando houver lojista pagando e RPO de
  24 h virar risco real.
- Rotina de backup lógico manual agendada (ex.: semanal) enquanto
  estiver no Free — precisa de onde guardar cifrado e quem roda.
