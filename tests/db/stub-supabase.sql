-- Stub mínimo do Supabase para rodar a baseline + testes de isolamento
-- num Postgres local descartável. NÃO aplicar em projeto Supabase real
-- (lá auth/storage/roles já existem) e NUNCA em produção.
-- Uso: psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/db/stub-supabase.sql
--      psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/baseline/schema.sql
--      psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261226000002_bloco0_governanca_drift.sql
--      psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/db/isolamento.sql

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end $$;

create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);

-- auth.uid() lê o GUC que o teste define por sessão (equivalente ao JWT).
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('app.current_user_id', true), '')::uuid
$$;

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text, owner uuid
);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[]
language sql immutable as $$
  select string_to_array(regexp_replace(name, '/[^/]*$', ''), '/')
$$;
grant usage on schema public, auth, storage to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
