-- Testes negativos de isolamento entre 2 lojas (RLS/PostgREST).
-- Roda contra banco de TESTE/local com baseline + migration de drift
-- aplicadas (ver tests/db/stub-supabase.sql). NUNCA contra produção:
-- cria dados fictícios das lojas A/B abaixo.
-- Falha = exception com o nome do caso. Sucesso = 'ISOLAMENTO OK'.

\set ON_ERROR_STOP on
begin;

-- Seed fictício (como dono do banco, equivalente ao service_role).
insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
on conflict do nothing;
insert into public.loja_config (user_id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
insert into public.clientes (id, user_id, nome) values
  ('a0000000-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Cliente A'),
  ('b0000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Cliente B');
insert into public.estoque (id, user_id, nome, preco_custo) values
  ('a0000000-0000-0000-0000-000000000002','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Peca A', 50),
  ('b0000000-0000-0000-0000-000000000002','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Peca B', 60);
insert into public.vendas (id, user_id, valor, data_venda) values
  ('a0000000-0000-0000-0000-000000000003','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',100,'2026-12-26'),
  ('b0000000-0000-0000-0000-000000000003','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',200,'2026-12-26');
insert into public.whatsapp_contatos (id, user_id, phone) values
  ('a0000000-0000-0000-0000-000000000004','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','5500000000001'),
  ('b0000000-0000-0000-0000-000000000004','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','5500000000002');
insert into public.alertas_estoque (user_id, mensagem) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','alerta A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','alerta B');
insert into public.relatorios_semanais (user_id, semana_inicio, semana_fim, relatorio) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-12-21','2026-12-27','rel A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','2026-12-21','2026-12-27','rel B');
insert into public.assinaturas (user_id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

-- ===== Loja A logada (authenticated + auth.uid() = A) =====
set local role authenticated;
select set_config('app.current_user_id','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',true);

do $$ declare n int; begin
  select count(*) into n from public.clientes;
  if n <> 1 then raise exception 'FALHA leitura clientes: A ve % linhas (esperado 1)', n; end if;
  select count(*) into n from public.estoque;
  if n <> 1 then raise exception 'FALHA leitura estoque: A ve % linhas', n; end if;
  select count(*) into n from public.vendas;
  if n <> 1 then raise exception 'FALHA leitura vendas: A ve % linhas', n; end if;
  select count(*) into n from public.whatsapp_contatos;
  if n <> 1 then raise exception 'FALHA leitura contatos: A ve % linhas', n; end if;
  select count(*) into n from public.alertas_estoque;
  if n <> 1 then raise exception 'FALHA alertas_estoque: A ve % linhas (policy do drift?)', n; end if;
  select count(*) into n from public.relatorios_semanais;
  if n <> 1 then raise exception 'FALHA relatorios_semanais: A ve % linhas (policy do drift?)', n; end if;
  select count(*) into n from public.clientes where id='b0000000-0000-0000-0000-000000000001';
  if n <> 0 then raise exception 'FALHA IDOR leitura: A leu cliente de B pelo id'; end if;
end $$;

do $$ declare n int; begin
  update public.clientes set nome='invadido' where id='b0000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHA IDOR update: A alterou cliente de B'; end if;
  delete from public.estoque where id='b0000000-0000-0000-0000-000000000002';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHA IDOR delete: A apagou estoque de B'; end if;
  update public.assinaturas set status='ativa' where user_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHA billing: loja alterou a propria assinatura (S-09)'; end if;
end $$;

do $$ begin
  begin
    insert into public.clientes (user_id, nome)
    values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','plantado em B');
    raise exception 'FALHA insert cruzado: A criou cliente em nome de B';
  exception when insufficient_privilege then null; -- esperado (RLS with check)
  end;
  begin
    insert into storage.objects (bucket_id, name)
    values ('biblioteca','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/foto.jpg');
    raise exception 'FALHA storage: A subiu foto na pasta de B';
  exception when insufficient_privilege then null;
  end;
end $$;

insert into storage.objects (bucket_id, name)
values ('biblioteca','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/foto.jpg');
do $$ declare n int; begin
  select count(*) into n from storage.objects;
  if n <> 1 then raise exception 'FALHA storage leitura: A ve % objetos', n; end if;
end $$;

-- ===== Anônimo (chave anon pública, sem sessão) =====
reset role;
set local role anon;
select set_config('app.current_user_id','',true);
do $$ declare n int; begin
  begin
    select count(*) into n from public.estoque;
    if n <> 0 then raise exception 'FALHA anon: leu % linhas de estoque (C-03)', n; end if;
  exception when insufficient_privilege then null; -- grant revogado: ok
  end;
  select count(*) into n from public.clientes;
  if n <> 0 then raise exception 'FALHA anon: leu % clientes', n; end if;
end $$;

-- ===== Constraint do drift: upsert contato_insights =====
reset role;
insert into public.contato_insights (user_id, contato_id, cliente_id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','a0000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001')
on conflict (user_id, cliente_id) do update set updated_at = now();
insert into public.contato_insights (user_id, contato_id, cliente_id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','a0000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001')
on conflict (user_id, cliente_id) do update set updated_at = now();
do $$ declare n int; begin
  select count(*) into n from public.contato_insights;
  if n <> 1 then raise exception 'FALHA upsert contato_insights: % linhas (esperado 1)', n; end if;
end $$;

-- service_role fura RLS por desenho: rota de servidor TEM que filtrar
-- user_id no código (coberto por tests/isolamento-lojas.test.mts).
set local role service_role;
do $$ declare n int; begin
  select count(*) into n from public.clientes;
  if n <> 2 then raise exception 'service_role deveria ver as 2 lojas, viu %', n; end if;
end $$;

rollback;
select 'ISOLAMENTO OK' as resultado;
