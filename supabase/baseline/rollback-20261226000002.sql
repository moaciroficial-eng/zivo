-- Rollback da migration 20261226000002_bloco0_governanca_drift.sql
-- Volta ao estado anterior (alertas/relatorios deny-all pro cliente
-- logado; upsert de contato_insights por user_id,cliente_id volta a
-- falhar). Só usar se a migration causar problema comprovado.
drop policy if exists "user_own_alertas" on public.alertas_estoque;
drop policy if exists "user_own_relatorios" on public.relatorios_semanais;
drop index if exists public.contato_insights_user_cliente_idx;
alter function public.recalcular_saldo_credito() reset search_path;
