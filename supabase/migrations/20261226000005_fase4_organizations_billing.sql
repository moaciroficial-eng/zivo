-- ══════════════════════════════════════════════════════════════
-- Fase 4 (1/2) — Organizations, membros, papéis, billing, uso,
-- rate limit distribuído e admin global.
--
-- Decisão arquitetural (diagnóstico Fase 1 §3): NÃO renomear o
-- user_id físico das tabelas. user_id = dono da loja (tenantId);
-- membro resolve pro tenant do dono via organization_members.
--
-- ORDEM DE APLICAÇÃO: backup → esta migration → migration 20261226000006 →
-- validar (queries no fim) → só então considerar multi-usuário
-- ativo. O código do PR já roda antes dela (fallback legado) e
-- depois dela, sem janela de quebra pra Moca.us.
--
-- ANTES DE APLICAR, conferir: select count(*) from loja_config;
-- (esperado hoje: 1 — a Moca.us, que vira tenant 1 isento).
-- A loja mais antiga é marcada isenta (fundadora). Se houver mais
-- de uma loja e a fundadora não for a mais antiga, ajustar o
-- backfill antes de aplicar.
--
-- ROLLBACK: drop das tabelas novas (organizations,
-- organization_members, roles, permissions, role_permissions,
-- assinatura_eventos, uso_mensal, rate_limit_buckets,
-- admin_audit_logs), drop das colunas novas de assinaturas e das
-- funções consumir_rate_limit/registrar_uso_ia. Nenhum dado das
-- tabelas existentes é alterado além de assinaturas
-- (organization_id/isento preenchidos) — rollback não perde venda,
-- cliente nem conversa.
-- ══════════════════════════════════════════════════════════════

-- ── Organizations ─────────────────────────────────────────────
create table if not exists public.organizations (
  id            uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null unique references auth.users(id) on delete cascade,
  nome          text not null default 'Minha loja',
  status        text not null default 'ativa' check (status in ('ativa', 'bloqueada')),
  isento        boolean not null default false,  -- fundadora: nunca bloqueia por billing
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ── Membros (convite + papel) ─────────────────────────────────
create table if not exists public.organization_members (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  user_id           uuid references auth.users(id) on delete cascade,
  email             text,
  role              text not null default 'member' check (role in ('owner', 'admin', 'manager', 'member')),
  status            text not null default 'convite' check (status in ('ativo', 'convite', 'revogado')),
  convite_token_hash text,
  convite_expira_em timestamptz,
  convidado_por     uuid,
  aceito_em         timestamptz,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now()
);
create unique index if not exists organization_members_org_user_uidx
  on public.organization_members (organization_id, user_id) where user_id is not null;
create unique index if not exists organization_members_org_email_uidx
  on public.organization_members (organization_id, lower(email)) where email is not null;
create index if not exists organization_members_user_status_idx
  on public.organization_members (user_id, status);
create index if not exists organization_members_email_status_idx
  on public.organization_members (lower(email), status);
create index if not exists organization_members_token_idx
  on public.organization_members (convite_token_hash) where convite_token_hash is not null;

-- ── Papéis/permissões (registro consultável; a matriz executável
--    vive em lib/tenant-core.ts e deve andar junto) ────────────
create table if not exists public.roles (
  nome text primary key, descricao text not null
);
create table if not exists public.permissions (
  nome text primary key, descricao text not null
);
create table if not exists public.role_permissions (
  role text not null references public.roles(nome) on delete cascade,
  permission text not null references public.permissions(nome) on delete cascade,
  primary key (role, permission)
);

insert into public.roles (nome, descricao) values
  ('owner', 'Dono da loja'), ('admin', 'Administrador'),
  ('manager', 'Gerente'), ('member', 'Funcionário')
on conflict (nome) do nothing;

insert into public.permissions (nome, descricao) values
  ('loja.ver', 'Ver a loja'), ('vendas.registrar', 'Registrar venda'),
  ('vendas.ver_valores', 'Ver faturamento e custo'), ('estoque.editar', 'Editar estoque'),
  ('estoque.preco', 'Alterar preço'), ('clientes.editar', 'Editar clientes'),
  ('whatsapp.atender', 'Atender no WhatsApp'), ('campanhas.disparar', 'Disparar campanhas'),
  ('configuracoes.editar', 'Editar configurações'), ('segredos.editar', 'Editar credenciais'),
  ('equipe.gerenciar', 'Gerenciar equipe'), ('assinatura.gerenciar', 'Gerenciar assinatura')
on conflict (nome) do nothing;

insert into public.role_permissions (role, permission) values
  ('owner','loja.ver'),('owner','vendas.registrar'),('owner','vendas.ver_valores'),
  ('owner','estoque.editar'),('owner','estoque.preco'),('owner','clientes.editar'),
  ('owner','whatsapp.atender'),('owner','campanhas.disparar'),('owner','configuracoes.editar'),
  ('owner','segredos.editar'),('owner','equipe.gerenciar'),('owner','assinatura.gerenciar'),
  ('admin','loja.ver'),('admin','vendas.registrar'),('admin','vendas.ver_valores'),
  ('admin','estoque.editar'),('admin','estoque.preco'),('admin','clientes.editar'),
  ('admin','whatsapp.atender'),('admin','campanhas.disparar'),('admin','configuracoes.editar'),
  ('admin','segredos.editar'),('admin','equipe.gerenciar'),('admin','assinatura.gerenciar'),
  ('manager','loja.ver'),('manager','vendas.registrar'),('manager','vendas.ver_valores'),
  ('manager','estoque.editar'),('manager','estoque.preco'),('manager','clientes.editar'),
  ('manager','whatsapp.atender'),('manager','campanhas.disparar'),
  ('member','loja.ver'),('member','vendas.registrar'),('member','clientes.editar'),
  ('member','whatsapp.atender')
on conflict do nothing;

-- ── Billing: colunas novas + histórico ────────────────────────
alter table public.assinaturas
  add column if not exists organization_id uuid references public.organizations(id) on delete set null,
  add column if not exists isento boolean not null default false,
  add column if not exists suspensa_em timestamptz,
  add column if not exists cancelada_em timestamptz,
  add column if not exists ultimo_aviso_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'assinaturas_status_check') then
    alter table public.assinaturas
      add constraint assinaturas_status_check
      check (status in ('trial', 'ativa', 'inadimplente', 'cancelada', 'suspensa'));
  end if;
end $$;

create table if not exists public.assinatura_eventos (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null,
  tipo      text not null,
  detalhe   jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists assinatura_eventos_user_idx
  on public.assinatura_eventos (user_id, criado_em desc);

-- ── Uso mensal (cota de IA por loja) ──────────────────────────
create table if not exists public.uso_mensal (
  user_id     uuid not null,
  mes         text not null,  -- YYYY-MM
  ia_chamadas integer not null default 0,
  atualizado_em timestamptz not null default now(),
  primary key (user_id, mes)
);

-- ── Rate limit distribuído (balde no Postgres, sem custo) ─────
create table if not exists public.rate_limit_buckets (
  chave         text primary key,
  janela_inicio timestamptz not null default now(),
  contador      integer not null default 0
);

create or replace function public.consumir_rate_limit(
  p_chave text, p_limite integer, p_janela_segundos integer
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_contador integer;
begin
  insert into public.rate_limit_buckets (chave, janela_inicio, contador)
  values (p_chave, now(), 1)
  on conflict (chave) do update set
    contador = case
      when public.rate_limit_buckets.janela_inicio < now() - make_interval(secs => p_janela_segundos)
        then 1
      else public.rate_limit_buckets.contador + 1
    end,
    janela_inicio = case
      when public.rate_limit_buckets.janela_inicio < now() - make_interval(secs => p_janela_segundos)
        then now()
      else public.rate_limit_buckets.janela_inicio
    end
  returning contador into v_contador;
  return v_contador <= p_limite;
end;
$$;

create or replace function public.registrar_uso_ia(
  p_user_id uuid, p_mes text
) returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_uso integer;
begin
  insert into public.uso_mensal (user_id, mes, ia_chamadas)
  values (p_user_id, p_mes, 1)
  on conflict (user_id, mes) do update set
    ia_chamadas = public.uso_mensal.ia_chamadas + 1,
    atualizado_em = now()
  returning ia_chamadas into v_uso;
  return v_uso;
end;
$$;

revoke all on function public.consumir_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.registrar_uso_ia(uuid, text) from public, anon, authenticated;
grant execute on function public.consumir_rate_limit(text, integer, integer) to service_role;
grant execute on function public.registrar_uso_ia(uuid, text) to service_role;

-- ── Auditoria do admin global ─────────────────────────────────
create table if not exists public.admin_audit_logs (
  id           uuid primary key default gen_random_uuid(),
  ator_email   text,
  acao         text not null,
  alvo_user_id uuid,
  detalhe      jsonb,
  criado_em    timestamptz not null default now()
);
create index if not exists admin_audit_logs_criado_idx
  on public.admin_audit_logs (criado_em desc);

-- ── Helper de membership (usado pela RLS da migration 03) ─────
create or replace function public.eh_membro_da_loja(p_owner_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where o.owner_user_id = p_owner_user_id
      and m.user_id = auth.uid()
      and m.status = 'ativo'
  );
$$;

create or replace function public.papel_na_loja(p_owner_user_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when auth.uid() = p_owner_user_id then 'owner'
    else (
      select m.role
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
      where o.owner_user_id = p_owner_user_id
        and m.user_id = auth.uid()
        and m.status = 'ativo'
      limit 1
    )
  end;
$$;

-- ── RLS das tabelas novas ─────────────────────────────────────
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.assinatura_eventos enable row level security;
alter table public.uso_mensal enable row level security;
alter table public.rate_limit_buckets enable row level security;
alter table public.admin_audit_logs enable row level security;

-- Leitura: membro vê a própria organização e a equipe dela.
-- Escrita: só service_role (rotas /api/equipe, /api/admin).
drop policy if exists "org member select" on public.organizations;
create policy "org member select" on public.organizations
  for select to authenticated
  using (owner_user_id = auth.uid() or public.eh_membro_da_loja(owner_user_id));

drop policy if exists "members select" on public.organization_members;
create policy "members select" on public.organization_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.organizations o
      where o.id = organization_id
        and (o.owner_user_id = auth.uid() or public.eh_membro_da_loja(o.owner_user_id))
    )
  );

drop policy if exists "roles select" on public.roles;
create policy "roles select" on public.roles for select to authenticated using (true);
drop policy if exists "permissions select" on public.permissions;
create policy "permissions select" on public.permissions for select to authenticated using (true);
drop policy if exists "role_permissions select" on public.role_permissions;
create policy "role_permissions select" on public.role_permissions for select to authenticated using (true);

drop policy if exists "assinatura_eventos own select" on public.assinatura_eventos;
create policy "assinatura_eventos own select" on public.assinatura_eventos
  for select to authenticated using (auth.uid() = user_id or public.eh_membro_da_loja(user_id));

drop policy if exists "uso_mensal own select" on public.uso_mensal;
create policy "uso_mensal own select" on public.uso_mensal
  for select to authenticated using (auth.uid() = user_id or public.eh_membro_da_loja(user_id));

-- rate_limit_buckets e admin_audit_logs: nenhuma policy (só service_role).
revoke all on table public.rate_limit_buckets from anon, authenticated;
revoke all on table public.admin_audit_logs from anon, authenticated;
revoke truncate, references, trigger, maintain on table
  public.organizations, public.organization_members, public.roles,
  public.permissions, public.role_permissions, public.assinatura_eventos,
  public.uso_mensal
from anon, authenticated;

-- ── Índices por tenant nas tabelas que mais filtram (P-02) ────
create index if not exists clientes_user_idx on public.clientes (user_id);
create index if not exists vendas_user_data_idx on public.vendas (user_id, data_venda);
create index if not exists estoque_user_idx on public.estoque (user_id);
create index if not exists whatsapp_mensagens_user_ts_idx on public.whatsapp_mensagens (user_id, timestamp desc);
create index if not exists crediario_user_idx on public.crediario (user_id);
create index if not exists campanhas_user_idx on public.campanhas (user_id);
create index if not exists caixas_user_idx on public.caixas (user_id);
create index if not exists contato_insights_user_idx on public.contato_insights (user_id);
-- Um número Meta = uma loja (webhook resolve sem ambiguidade).
create unique index if not exists loja_config_meta_phone_uidx
  on public.loja_config (meta_phone_number_id) where meta_phone_number_id is not null;

-- ── Backfill: lojas existentes viram organizações ─────────────
-- A mais antiga (Moca.us, tenant 1) nasce isenta de billing.
with lojas as (
  select user_id, nome_loja,
         row_number() over (order by created_at asc) as ordem
  from public.loja_config
)
insert into public.organizations (owner_user_id, nome, isento)
select user_id, coalesce(nullif(trim(nome_loja), ''), 'Minha loja'), ordem = 1
from lojas
on conflict (owner_user_id) do nothing;

insert into public.organization_members (organization_id, user_id, role, status, aceito_em)
select o.id, o.owner_user_id, 'owner', 'ativo', now()
from public.organizations o
on conflict do nothing;

update public.assinaturas a
   set organization_id = o.id,
       isento = a.isento or o.isento
  from public.organizations o
 where o.owner_user_id = a.user_id;

-- Tenant 1 sem assinatura: cria isenta (nunca bloqueia).
insert into public.assinaturas (user_id, organization_id, status, isento)
select o.owner_user_id, o.id, 'ativa', true
from public.organizations o
where o.isento
on conflict (user_id) do nothing;

-- Loja antiga sem assinatura: ganha trial de 14 dias a partir da
-- migration — enforcement não pode bloquear ninguém de surpresa
-- no dia da virada.
insert into public.assinaturas (user_id, organization_id, status, trial_ate, isento)
select o.owner_user_id, o.id, 'trial', now() + interval '14 days', false
from public.organizations o
where not o.isento
on conflict (user_id) do nothing;

-- ── Validação de integridade (falha = rollback da migration) ──
do $$
declare
  v_lojas integer; v_orgs integer; v_owners integer;
begin
  select count(*) into v_lojas from public.loja_config;
  select count(*) into v_orgs from public.organizations;
  select count(*) into v_owners from public.organization_members
   where role = 'owner' and status = 'ativo';
  if v_orgs < v_lojas then
    raise exception 'backfill incompleto: % lojas, % organizacoes', v_lojas, v_orgs;
  end if;
  if v_owners < v_orgs then
    raise exception 'backfill incompleto: % organizacoes, % owners ativos', v_orgs, v_owners;
  end if;
end $$;

-- Validação manual pós-aplicação (coordenador):
--   select count(*) from organizations;                -- = lojas
--   select nome, isento, status from organizations;    -- Moca isento=true
--   select role, status, count(*) from organization_members group by 1,2;
--   select status, isento from assinaturas;            -- tenant 1 isento
