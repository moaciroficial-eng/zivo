-- Fase 3 — correções críticas de segurança (auditoria 2026-12-25/26)
-- Aprovado pelo Moacir em 2026-12-26 ("Sim pode arrumar").
-- Rollback: recriar a policy/policies abaixo a partir das definições
-- registradas no relatório fase3-correcoes.md (não recomendado).

-- C-03: policy anon expunha o estoque inteiro de todas as lojas
-- (preco_custo, telefone de condicional) via PostgREST com a chave anon.
-- A vitrine do clube lê no servidor com service_role e colunas mínimas;
-- nenhuma view/função depende desta policy (verificado no catálogo).
drop policy if exists "Leitura pública MOCA" on public.estoque;
revoke all on table public.estoque from anon;

-- S-09: billing mass assignment — a loja podia INSERT/UPDATE da própria
-- linha em assinaturas em qualquer coluna (status/plano/trial_ate).
-- Toda escrita legítima já é via service_role (criar/webhook/lib).
drop policy if exists "assinatura own insert" on public.assinaturas;
drop policy if exists "assinatura own update" on public.assinaturas;

-- C-04: expurgo das credenciais históricas gravadas em raw.__creds
-- (1.346 linhas até 2026-12-10; o código já não grava mais).
-- Remove só a chave, preserva o resto do payload. Sem ler o valor.
update public.whatsapp_mensagens
   set raw = raw - '__creds'
 where raw ? '__creds';

-- Higiene de grants: anon/authenticated tinham TRUNCATE/REFERENCES/
-- TRIGGER/MAINTAIN em 42 tabelas (TRUNCATE não passa por RLS).
-- Mantém o DML que o PostgREST usa (protegido por RLS).
do $$
declare t record;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format(
      'revoke truncate, references, trigger, maintain on table public.%I from anon, authenticated',
      t.tablename
    );
  end loop;
end $$;

-- S-11 (parcial): bucket biblioteca público sem limite de tamanho.
-- Limite generoso p/ vídeo de produto; allowlist de mime fica pra fase
-- do bucket privado (mídia de conversa), pra não quebrar upload atual.
update storage.buckets
   set file_size_limit = 52428800  -- 50 MB
 where id = 'biblioteca';
