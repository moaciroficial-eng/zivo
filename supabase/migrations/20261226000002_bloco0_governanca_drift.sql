-- Bloco 0 (governança) — correções seguras do drift schema x migrations.
-- Diagnóstico: fase1-diagnostico.md seção 2 / Anexo A §2.3, §2.7.
-- NÃO aplicada em produção por esta frente: o coordenador aplica após o
-- merge, com backup/snapshot antes (ver docs/operations/backup-recovery.md).
-- Rollback: supabase/baseline/rollback-20261226000002.sql
-- Idempotente: pode rodar num banco novo (pós-baseline) ou em produção.

-- 1) alertas_estoque e relatorios_semanais: RLS ligado SEM policy em
--    produção (deny-all pro cliente logado; a migration
--    20260812000003 do repo nunca refletiu). Recria a policy padrão
--    da casa (auth.uid() = user_id). Não abre nada pra anon: sem
--    sessão, auth.uid() é nulo e não casa com user_id not null.
drop policy if exists "user_own_alertas" on public.alertas_estoque;
create policy "user_own_alertas" on public.alertas_estoque
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "user_own_relatorios" on public.relatorios_semanais;
create policy "user_own_relatorios" on public.relatorios_semanais
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 2) contato_insights: o código faz upsert com
--    onConflict 'user_id,cliente_id' (app/api/clientes/calcular-insight,
--    app/api/cron/inteligencia-v2), mas só existe unique em contato_id —
--    o upsert falha em runtime. Conferido em produção em 2026-12-26
--    (somente agregado): 105 linhas, 79 com cliente_id, ZERO duplicadas
--    em (user_id, cliente_id). Índice único seguro, sem dedupe.
--    cliente_id nulo continua permitido (nulls distintos).
create unique index if not exists contato_insights_user_cliente_idx
  on public.contato_insights (user_id, cliente_id);

-- 3) recalcular_saldo_credito é SECURITY DEFINER sem search_path fixo
--    (as outras 4 funções já têm). Fixa o search_path; o corpo usa
--    nomes não qualificados de public, comportamento idêntico.
alter function public.recalcular_saldo_credito()
  set search_path = public, pg_temp;
