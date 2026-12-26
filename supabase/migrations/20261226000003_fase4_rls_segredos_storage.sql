-- ══════════════════════════════════════════════════════════════
-- Fase 4 (2/2) — Segredos fora da sessão (S-08), bucket privado
-- de conversa (S-11), RLS por membership e limites de plano.
--
-- Pré-requisito: migration 20261226000002 aplicada e código do
-- PR já em produção (ele lê loja_segredos com fallback pra coluna
-- legada; esta migration copia e ZERA a coluna legada).
--
-- ROLLBACK:
-- - segredos: copiar de volta loja_segredos → loja_config e
--   dropar loja_segredos (valores preservados);
-- - RLS: recriar policies own (auth.uid() = user_id) — o loop
--   abaixo é reversível trocando a expressão;
-- - bucket conversas: apagar policies/bucket (mídia já gravada
--   nele precisa ser copiada antes, senão o inbox perde acesso);
-- - colunas Z-API dropadas: recriar vazias (credenciais legadas
--   são destruídas de propósito — não devem voltar);
-- - triggers de limite: drop trigger/function.
-- ══════════════════════════════════════════════════════════════

-- ── loja_segredos: só service_role ────────────────────────────
create table if not exists public.loja_segredos (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  meta_access_token text,
  fiscal_csc        text,
  fiscal_cert_senha text,
  mp_access_token   text,
  modo_pin_hash     text,
  atualizado_em     timestamptz not null default now()
);
alter table public.loja_segredos enable row level security;
-- Nenhuma policy: anon/authenticated não leem nem escrevem.
revoke all on table public.loja_segredos from anon, authenticated;

-- Copia da coluna legada (sem sobrescrever valor já migrado).
insert into public.loja_segredos
  (user_id, meta_access_token, fiscal_csc, fiscal_cert_senha, mp_access_token, modo_pin_hash)
select user_id, meta_access_token, fiscal_csc, fiscal_cert_senha, mp_access_token, modo_pin_hash
from public.loja_config
on conflict (user_id) do update set
  meta_access_token = coalesce(public.loja_segredos.meta_access_token, excluded.meta_access_token),
  fiscal_csc        = coalesce(public.loja_segredos.fiscal_csc, excluded.fiscal_csc),
  fiscal_cert_senha = coalesce(public.loja_segredos.fiscal_cert_senha, excluded.fiscal_cert_senha),
  mp_access_token   = coalesce(public.loja_segredos.mp_access_token, excluded.mp_access_token),
  modo_pin_hash     = coalesce(public.loja_segredos.modo_pin_hash, excluded.modo_pin_hash);

-- Zera o legado: sessão da loja não alcança mais segredo nenhum.
update public.loja_config set
  meta_access_token = null,
  fiscal_csc = null,
  fiscal_cert_senha = null,
  mp_access_token = null,
  modo_pin_hash = null
where meta_access_token is not null or fiscal_csc is not null
   or fiscal_cert_senha is not null or mp_access_token is not null
   or modo_pin_hash is not null;

-- WhatsApp é só Meta oficial: normaliza provider e destrói as
-- credenciais legadas Z-API (código removido no mesmo PR).
update public.loja_config set whatsapp_provider = 'meta'
 where whatsapp_provider is distinct from 'meta';
alter table public.loja_config
  drop column if exists zapi_instance_id,
  drop column if exists zapi_token,
  drop column if exists zapi_client_token;

-- ── Bucket privado de mídia de conversa (S-11) ────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'conversas', 'conversas', false, 52428800,
  array['image/jpeg','image/png','image/webp','image/gif',
        'video/mp4','video/3gpp',
        'audio/ogg','audio/mpeg','audio/mp4','audio/aac','audio/amr',
        'application/pdf','application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/plain']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 52428800;

-- Path = <tenantId>/<arquivo>. Membro da loja acessa; ninguém mais.
-- (A rota /api/whatsapp/midia usa service_role + signed URL; estas
-- policies cobrem acesso direto autenticado, defesa em profundidade.)
create or replace function public.eh_membro_da_loja_texto(p_owner text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
begin
  return public.eh_membro_da_loja(p_owner::uuid) or auth.uid()::text = p_owner;
exception when others then
  return false;
end;
$$;

drop policy if exists "conversas membro select" on storage.objects;
create policy "conversas membro select" on storage.objects
  for select to authenticated
  using (bucket_id = 'conversas' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]));
drop policy if exists "conversas membro insert" on storage.objects;
create policy "conversas membro insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'conversas' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]));
drop policy if exists "conversas membro delete" on storage.objects;
create policy "conversas membro delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'conversas' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]));

-- Biblioteca (produto, pública pra vitrine/Meta): membro também
-- gerencia foto na pasta da loja, não só na pasta do próprio login.
drop policy if exists "biblioteca membro select" on storage.objects;
create policy "biblioteca membro select" on storage.objects
  for select to authenticated
  using (bucket_id = 'biblioteca' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]));
drop policy if exists "biblioteca membro insert" on storage.objects;
create policy "biblioteca membro insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'biblioteca' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]));
drop policy if exists "biblioteca membro update" on storage.objects;
create policy "biblioteca membro update" on storage.objects
  for update to authenticated
  using (bucket_id = 'biblioteca' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]))
  with check (bucket_id = 'biblioteca' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]));
drop policy if exists "biblioteca membro delete" on storage.objects;
create policy "biblioteca membro delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'biblioteca' and public.eh_membro_da_loja_texto((storage.foldername(name))[1]));

-- ── RLS por membership ────────────────────────────────────────
-- Troca a expressão own (auth.uid() = user_id) por membership,
-- preservando o comando de cada policy (SELECT continua SELECT,
-- tabela sem UPDATE continua sem UPDATE). Exceções:
-- - assinaturas/assinatura_eventos/uso_mensal: já tratadas;
-- - push_subscriptions: aparelho da pessoa, continua own;
-- - tabelas só-service_role (sem policy): continuam sem policy.
-- Papel: metas/relatórios só owner/admin/manager; escrita de
-- configuração só owner/admin; apagar venda/caixa/crediário só
-- manager+. Operacional (vendas do mês, caixa aberto, crediário)
-- é membership: o funcionário precisa pra vender — valores são
-- escondidos na UI (modo funcionária) e a permissão fina mora na
-- API. A garantia do RLS aqui é isolamento ENTRE lojas.
do $$
declare
  pol record;
  expr text;
  tabelas_financeiras text[] := array['metas', 'relatorios_semanais'];
  tabelas_delete_restrito text[] := array[
    'vendas', 'caixas', 'crediario', 'parcelas_crediario', 'cliente_creditos'
  ];
begin
  for pol in
    select p.tablename, p.policyname, p.cmd
    from pg_policies p
    where p.schemaname = 'public'
      and p.tablename not in (
        'assinaturas', 'assinatura_eventos', 'uso_mensal',
        'push_subscriptions', 'organizations', 'organization_members',
        'roles', 'permissions', 'role_permissions',
        'loja_segredos', 'rate_limit_buckets', 'admin_audit_logs'
      )
      and exists (
        select 1 from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = p.tablename
          and c.column_name = 'user_id'
      )
  loop
    if pol.tablename = any (tabelas_financeiras) then
      expr := 'public.papel_na_loja(user_id) in (''owner'', ''admin'', ''manager'')';
    elsif pol.tablename = any (tabelas_delete_restrito) and pol.cmd = 'DELETE' then
      expr := 'public.papel_na_loja(user_id) in (''owner'', ''admin'', ''manager'')';
    elsif pol.tablename = 'loja_config' and pol.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL') then
      -- leitura pra equipe; escrita de configuração só owner/admin.
      -- (ALL vira SELECT membership + escrita restrita abaixo.)
      expr := 'public.papel_na_loja(user_id) in (''owner'', ''admin'')';
    else
      expr := '(auth.uid() = user_id or public.eh_membro_da_loja(user_id))';
    end if;

    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);

    if pol.tablename = 'loja_config' and pol.cmd = 'ALL' then
      execute format(
        'create policy %I on public.%I for select to authenticated using ((auth.uid() = user_id or public.eh_membro_da_loja(user_id)))',
        pol.policyname || ' select', pol.tablename);
      execute format(
        'create policy %I on public.%I for insert to authenticated with check (%s)',
        pol.policyname || ' insert', pol.tablename, expr);
      execute format(
        'create policy %I on public.%I for update to authenticated using (%s) with check (%s)',
        pol.policyname || ' update', pol.tablename, expr, expr);
      execute format(
        'create policy %I on public.%I for delete to authenticated using (%s)',
        pol.policyname || ' delete', pol.tablename, expr);
    elsif pol.cmd = 'SELECT' then
      execute format('create policy %I on public.%I for select to authenticated using (%s)',
        pol.policyname, pol.tablename, expr);
    elsif pol.cmd = 'INSERT' then
      execute format('create policy %I on public.%I for insert to authenticated with check (%s)',
        pol.policyname, pol.tablename, expr);
    elsif pol.cmd = 'UPDATE' then
      execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)',
        pol.policyname, pol.tablename, expr, expr);
    elsif pol.cmd = 'DELETE' then
      execute format('create policy %I on public.%I for delete to authenticated using (%s)',
        pol.policyname, pol.tablename, expr);
    else -- ALL
      if pol.tablename = any (tabelas_delete_restrito) then
        execute format(
          'create policy %I on public.%I for select to authenticated using ((auth.uid() = user_id or public.eh_membro_da_loja(user_id)))',
          pol.policyname || ' select', pol.tablename);
        execute format(
          'create policy %I on public.%I for insert to authenticated with check ((auth.uid() = user_id or public.eh_membro_da_loja(user_id)))',
          pol.policyname || ' insert', pol.tablename);
        execute format(
          'create policy %I on public.%I for update to authenticated using ((auth.uid() = user_id or public.eh_membro_da_loja(user_id))) with check ((auth.uid() = user_id or public.eh_membro_da_loja(user_id)))',
          pol.policyname || ' update', pol.tablename);
        execute format(
          'create policy %I on public.%I for delete to authenticated using (public.papel_na_loja(user_id) in (''owner'', ''admin'', ''manager''))',
          pol.policyname || ' delete', pol.tablename);
      else
        execute format('create policy %I on public.%I for all to authenticated using (%s) with check (%s)',
          pol.policyname, pol.tablename, expr, expr);
      end if;
    end if;
  end loop;
end $$;

-- Tabelas que estavam sem policy por drift (deny-all): ganham
-- membership, senão a funcionalidade via cliente autenticado morre.
drop policy if exists "alertas membership" on public.alertas_estoque;
create policy "alertas membership" on public.alertas_estoque
  for all to authenticated
  using (auth.uid() = user_id or public.eh_membro_da_loja(user_id))
  with check (auth.uid() = user_id or public.eh_membro_da_loja(user_id));

drop policy if exists "relatorios membership" on public.relatorios_semanais;
create policy "relatorios membership" on public.relatorios_semanais
  for select to authenticated
  using (public.papel_na_loja(user_id) in ('owner', 'admin', 'manager'));

-- ── Limites de plano no banco (produtos/clientes) ─────────────
-- Enforcement server-side pra insert direto via PostgREST também
-- respeitar o plano. Loja isenta e loja sem organização (legado)
-- não são barradas. Trial = limites do Pro. Espelha lib/assinatura.
create or replace function public.checar_limite_plano()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_isento boolean;
  v_plano text;
  v_status text;
  v_limite integer;
  v_total integer;
begin
  select o.isento into v_isento
  from public.organizations o where o.owner_user_id = new.user_id;
  if v_isento is null or v_isento then
    return new;  -- sem organização (legado) ou fundadora: sem limite
  end if;

  select a.plano, a.status into v_plano, v_status
  from public.assinaturas a where a.user_id = new.user_id;

  if tg_table_name = 'estoque' then
    v_limite := case when v_status = 'trial' or v_plano is null or v_plano = 'pro' then 5000 else 500 end;
    select count(*) into v_total from public.estoque where user_id = new.user_id;
  else
    v_limite := case when v_status = 'trial' or v_plano is null or v_plano = 'pro' then 10000 else 1000 end;
    select count(*) into v_total from public.clientes where user_id = new.user_id;
  end if;

  if v_total >= v_limite then
    raise exception 'Limite do plano atingido (% registros). Faça upgrade em Assinatura.', v_limite
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists estoque_limite_plano on public.estoque;
create trigger estoque_limite_plano
  before insert on public.estoque
  for each row execute function public.checar_limite_plano();

drop trigger if exists clientes_limite_plano on public.clientes;
create trigger clientes_limite_plano
  before insert on public.clientes
  for each row execute function public.checar_limite_plano();

-- ── Validação (falha = rollback) ──────────────────────────────
do $$
declare
  v_restantes integer;
begin
  select count(*) into v_restantes from public.loja_config
   where meta_access_token is not null or fiscal_csc is not null
      or fiscal_cert_senha is not null or mp_access_token is not null
      or modo_pin_hash is not null;
  if v_restantes > 0 then
    raise exception 'segredo legado restante em loja_config: % linhas', v_restantes;
  end if;
  if not exists (select 1 from storage.buckets where id = 'conversas' and public = false) then
    raise exception 'bucket conversas nao criado privado';
  end if;
end $$;

-- Validação manual pós-aplicação (coordenador):
--   select count(*) from loja_segredos;                 -- = lojas
--   select id, public from storage.buckets;             -- conversas=false
--   select tablename, cmd, policyname from pg_policies
--    where schemaname='public' order by 1,2;            -- membership
--   -- teste negativo com 2 lojas (banco de teste): membro da loja A
--   -- não lê estoque/clientes/vendas da loja B via PostgREST.
