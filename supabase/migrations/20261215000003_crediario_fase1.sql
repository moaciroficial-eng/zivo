-- Crediário Fase 1 — fundação do dinheiro (aprovado pelo Moacir em 15/12/2026).
--
-- O crediário registrava a dívida, mas não controlava o dinheiro:
-- pagamento parcial APAGAVA o valor original da parcela, não havia
-- histórico de quem pagou/quando/como, o "a receber" ficava errado
-- depois de parcial, e venda/recebimento eram gravados em pedaços
-- pelo navegador, sem transação (falha no meio = dinheiro desencontrado
-- em silêncio).
--
-- Esta migration, aditiva e idempotente:
--   1. parcelas_crediario.valor_pago — a parcela guarda o original
--      (valor), quanto já pagou (valor_pago) e o saldo é a diferença.
--   2. crediario_pagamentos — livro de pagamentos: cada recebimento é
--      um registro próprio, com data do pagamento (editável: cliente
--      pagou dia 3, lança dia 5 com a data certa), data de lançamento
--      separada (registrado_em), forma, quem recebeu e estorno sem
--      apagar nada.
--   3. crediario.forma_entrada — como a entrada foi paga (pix/dinheiro…)
--      pra entrar no caixa certo.
--   4. clientes.limite_crediario — limite manual opcional do dono;
--      sem ele, o sistema sugere pelo score de bom pagador.
--   5. Funções transacionais (mesmo desenho da portinha do agente,
--      confirmar_agente_venda): receber_crediario,
--      estornar_pagamento_crediario e registrar_venda_crediario —
--      tudo ou nada, sempre filtrando pela loja do usuário logado.
--
-- Preview e produção compartilham o banco: o código novo funciona
-- antes desta migration (score/limite/a-receber leem o que já existe;
-- receber/vender no crediário avisa "aguardando ativação" e NÃO grava
-- pelo caminho antigo). Aplicar esta migration é o passo de ativação,
-- depois da aprovação do Moacir.

-- 1 ── Parcela guarda original + pago ────────────────────────────────
alter table public.parcelas_crediario
  add column if not exists valor_pago numeric(12,2) not null default 0;

-- Parcela já paga no modelo antigo: pagou o valor que está lá.
-- Parcial antigo já tinha o valor reduzido na época (o original se
-- perdeu lá atrás) — o saldo continua certo, só o histórico antigo
-- de parcial não tem como recuperar.
update public.parcelas_crediario
   set valor_pago = valor
 where pago = true and valor_pago = 0;

-- 2 ── Forma da entrada + limite manual ──────────────────────────────
alter table public.crediario
  add column if not exists forma_entrada text;

alter table public.clientes
  add column if not exists limite_crediario numeric(12,2);

-- 3 ── Livro de pagamentos ────────────────────────────────────────────
create table if not exists public.crediario_pagamentos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  crediario_id uuid not null references public.crediario(id) on delete cascade,
  parcela_id uuid references public.parcelas_crediario(id) on delete set null,
  cliente_id uuid references public.clientes(id) on delete set null,
  -- um recebimento pode abater mais de uma parcela: as linhas do mesmo
  -- recebimento compartilham o grupo (estorno desfaz o grupo inteiro)
  grupo_id uuid not null default gen_random_uuid(),
  valor numeric(12,2) not null check (valor > 0),
  forma_pagamento text not null default 'outros'
    check (forma_pagamento in ('pix','dinheiro','debito','credito','outros')),
  -- data em que o cliente pagou de verdade (pode ser retroativa)
  data_pagamento date not null,
  -- data/hora em que foi lançado no sistema
  registrado_em timestamptz not null default now(),
  recebido_por text,
  -- lançamento no caixa/faturamento gerado por este recebimento
  venda_id uuid references public.vendas(id) on delete set null,
  observacao text,
  estornado_em timestamptz,
  estorno_motivo text,
  created_at timestamptz not null default now()
);

create index if not exists idx_crediario_pagamentos_crediario
  on public.crediario_pagamentos (crediario_id, data_pagamento desc);
create index if not exists idx_crediario_pagamentos_cliente
  on public.crediario_pagamentos (cliente_id, data_pagamento desc);
create index if not exists idx_crediario_pagamentos_grupo
  on public.crediario_pagamentos (grupo_id);

alter table public.crediario_pagamentos enable row level security;

drop policy if exists "user_crediario_pagamentos" on public.crediario_pagamentos;
create policy "user_crediario_pagamentos" on public.crediario_pagamentos
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Histórico mínimo do que já foi pago antes do livro existir: parcela
-- paga vira um registro com a data de pagamento que estava gravada.
-- Forma desconhecida fica 'outros' — não inventa dado.
insert into public.crediario_pagamentos
  (user_id, crediario_id, parcela_id, cliente_id, valor, forma_pagamento,
   data_pagamento, recebido_por, observacao)
select p.user_id, p.crediario_id, p.id, c.cliente_id, p.valor, 'outros',
       coalesce(p.data_pagamento, p.data_vencimento), null,
       'Pagamento anterior ao livro de pagamentos (histórico recuperado)'
  from public.parcelas_crediario p
  join public.crediario c on c.id = p.crediario_id
 where p.pago = true
   and p.valor > 0
   and not exists (
     select 1 from public.crediario_pagamentos cp where cp.parcela_id = p.id
   );

-- 4 ── Receber parcela (transação única) ──────────────────────────────
-- Distribui a partir da parcela clicada e, se sobrar, nas próximas em
-- aberto. Grava livro + parcelas + lançamento no caixa + status do
-- crediário numa transação só: ou entra tudo, ou não entra nada.
create or replace function public.receber_crediario(
  p_crediario_id uuid,
  p_parcela_id uuid,
  p_valor numeric,
  p_forma text,
  p_data_pagamento date,
  p_recebido_por text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_crediario public.crediario%rowtype;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_saldo_total numeric(12,2);
  v_restante numeric(12,2);
  v_grupo uuid := gen_random_uuid();
  v_venda_id uuid;
  v_caixa_id uuid;
  v_aplicado numeric(12,2) := 0;
  v_parcela record;
  v_abate numeric(12,2);
  v_quitado boolean;
begin
  if v_user_id is null then
    raise exception 'Sessão expirada. Entre de novo pra receber.';
  end if;
  if p_valor is null or p_valor <= 0 then
    raise exception 'Informe um valor maior que zero.';
  end if;
  if p_forma not in ('pix','dinheiro','debito','credito') then
    raise exception 'Forma de pagamento inválida.';
  end if;
  if p_data_pagamento is null or p_data_pagamento > v_hoje then
    raise exception 'Data do pagamento não pode ser no futuro.';
  end if;

  select * into v_crediario
    from public.crediario
   where id = p_crediario_id and user_id = v_user_id
   for update;
  if not found then
    raise exception 'Crediário não encontrado.';
  end if;

  -- trava as parcelas em aberto enquanto distribui
  perform 1 from public.parcelas_crediario
   where crediario_id = p_crediario_id and user_id = v_user_id
   for update;

  select coalesce(sum(greatest(valor - valor_pago, 0)), 0) into v_saldo_total
    from public.parcelas_crediario
   where crediario_id = p_crediario_id and user_id = v_user_id;

  if v_saldo_total <= 0.005 then
    raise exception 'Esse crediário já está quitado.';
  end if;
  if p_valor > v_saldo_total + 0.005 then
    raise exception 'Valor maior que o saldo do crediário (%).', v_saldo_total;
  end if;

  -- caixa do dia do pagamento (se houver); lançamento retroativo cai
  -- no caixa daquele dia, não no de hoje
  select id into v_caixa_id
    from public.caixas
   where user_id = v_user_id
     and (data_abertura at time zone 'America/Sao_Paulo')::date = p_data_pagamento
   order by data_abertura desc
   limit 1;
  if v_caixa_id is null and p_data_pagamento = v_hoje then
    select id into v_caixa_id
      from public.caixas
     where user_id = v_user_id and status = 'aberto'
     order by data_abertura desc
     limit 1;
  end if;

  -- lançamento no faturamento/caixa (mesmo desenho de antes, agora
  -- dentro da transação e ligado ao livro pelo venda_id)
  insert into public.vendas
    (user_id, cliente_id, cliente_nome, valor, data_venda, forma_pagamento, caixa_id, produtos)
  values
    (v_user_id, v_crediario.cliente_id, v_crediario.cliente_nome,
     round(p_valor, 2), p_data_pagamento::text, p_forma, v_caixa_id, '[]'::jsonb)
  returning id into v_venda_id;

  v_restante := round(p_valor, 2);
  for v_parcela in
    select * from public.parcelas_crediario
     where crediario_id = p_crediario_id and user_id = v_user_id
       and valor - valor_pago > 0.005
     order by (id = p_parcela_id) desc, numero
  loop
    exit when v_restante <= 0.005;
    v_abate := least(v_restante, round(v_parcela.valor - v_parcela.valor_pago, 2));

    insert into public.crediario_pagamentos
      (user_id, crediario_id, parcela_id, cliente_id, grupo_id, valor,
       forma_pagamento, data_pagamento, recebido_por, venda_id)
    values
      (v_user_id, p_crediario_id, v_parcela.id, v_crediario.cliente_id,
       v_grupo, v_abate, p_forma, p_data_pagamento,
       nullif(trim(coalesce(p_recebido_por, '')), ''), v_venda_id);

    update public.parcelas_crediario
       set valor_pago = round(valor_pago + v_abate, 2),
           pago = (round(valor_pago + v_abate, 2) >= valor - 0.005),
           data_pagamento = case
             when round(valor_pago + v_abate, 2) >= valor - 0.005
             then p_data_pagamento else data_pagamento end
     where id = v_parcela.id;

    v_aplicado := v_aplicado + v_abate;
    v_restante := round(v_restante - v_abate, 2);
  end loop;

  select not exists (
    select 1 from public.parcelas_crediario
     where crediario_id = p_crediario_id and valor - valor_pago > 0.005
  ) into v_quitado;

  update public.crediario
     set status = case when v_quitado then 'quitado' else 'aberto' end
   where id = p_crediario_id;

  return jsonb_build_object(
    'aplicado', v_aplicado,
    'grupo_id', v_grupo,
    'venda_id', v_venda_id,
    'quitado', v_quitado
  );
end;
$$;

revoke all on function public.receber_crediario(uuid, uuid, numeric, text, date, text)
  from public, anon;
grant execute on function public.receber_crediario(uuid, uuid, numeric, text, date, text)
  to authenticated;

-- 5 ── Estornar recebimento (sem apagar o livro) ──────────────────────
create or replace function public.estornar_pagamento_crediario(
  p_grupo_id uuid,
  p_motivo text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_crediario_id uuid;
  v_venda_id uuid;
  v_total numeric(12,2);
  v_pag record;
begin
  if v_user_id is null then
    raise exception 'Sessão expirada. Entre de novo pra estornar.';
  end if;

  select crediario_id, venda_id, sum(valor)
    into v_crediario_id, v_venda_id, v_total
    from public.crediario_pagamentos
   where grupo_id = p_grupo_id and user_id = v_user_id
     and estornado_em is null
   group by crediario_id, venda_id;
  if v_crediario_id is null then
    raise exception 'Recebimento não encontrado ou já estornado.';
  end if;

  perform 1 from public.crediario
   where id = v_crediario_id and user_id = v_user_id for update;
  perform 1 from public.parcelas_crediario
   where crediario_id = v_crediario_id and user_id = v_user_id for update;

  for v_pag in
    select * from public.crediario_pagamentos
     where grupo_id = p_grupo_id and user_id = v_user_id
       and estornado_em is null
     for update
  loop
    if v_pag.parcela_id is not null then
      update public.parcelas_crediario p
         set valor_pago = greatest(round(p.valor_pago - v_pag.valor, 2), 0),
             pago = (greatest(round(p.valor_pago - v_pag.valor, 2), 0) >= p.valor - 0.005),
             data_pagamento = case
               when greatest(round(p.valor_pago - v_pag.valor, 2), 0) >= p.valor - 0.005
               then p.data_pagamento else null end
       where p.id = v_pag.parcela_id;
    end if;
  end loop;

  update public.crediario_pagamentos
     set estornado_em = now(),
         estorno_motivo = nullif(trim(coalesce(p_motivo, '')), '')
   where grupo_id = p_grupo_id and user_id = v_user_id
     and estornado_em is null;

  -- tira o lançamento do caixa/faturamento; o livro guarda o estorno
  if v_venda_id is not null then
    delete from public.vendas where id = v_venda_id and user_id = v_user_id;
  end if;

  update public.crediario set status = 'aberto' where id = v_crediario_id;

  return jsonb_build_object(
    'estornado', v_total,
    'crediario_id', v_crediario_id,
    'venda_id', v_venda_id
  );
end;
$$;

revoke all on function public.estornar_pagamento_crediario(uuid, text)
  from public, anon;
grant execute on function public.estornar_pagamento_crediario(uuid, text)
  to authenticated;

-- 6 ── Registrar venda no crediário (transação única) ─────────────────
-- Mesmo desenho da confirmar_agente_venda da portinha, pro balcão:
-- venda + baixa de estoque + haver usado + crediário + parcelas numa
-- transação só. Cliente é obrigatório (dívida "Avulso" sem dono acabou).
-- Payload:
--   { cliente_id, cliente_nome, total, entrada, forma_entrada,
--     num_parcelas, primeira_parcela, data_venda, caixa_id,
--     haver_usado, presente, tipo_presente, obs_presente,
--     presente_tamanho, para_dependente_id, para_dependente_nome,
--     cpf_nota, produtos: [{nome,tamanho,qtd,preco_unitario,desconto,
--     preco_custo,estoque_id}] }
create or replace function public.registrar_venda_crediario(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_cliente_id uuid := nullif(p_payload->>'cliente_id', '')::uuid;
  v_total numeric(12,2) := round(coalesce((p_payload->>'total')::numeric, 0), 2);
  v_entrada numeric(12,2) := round(coalesce((p_payload->>'entrada')::numeric, 0), 2);
  v_forma_entrada text := nullif(p_payload->>'forma_entrada', '');
  v_num_parcelas integer := coalesce((p_payload->>'num_parcelas')::integer, 0);
  v_primeira date := nullif(p_payload->>'primeira_parcela', '')::date;
  v_restante numeric(12,2);
  v_base numeric(12,2);
  v_venda_id uuid;
  v_crediario_id uuid;
  v_item jsonb;
  v_estoque record;
  v_tamanhos jsonb;
  v_idx integer;
  v_qtd integer;
  i integer;
  v_vencimento date;
  v_dia integer;
  v_ultimo_dia integer;
begin
  if v_user_id is null then
    raise exception 'Sessão expirada. Entre de novo pra vender.';
  end if;
  if v_cliente_id is null then
    raise exception 'Crediário exige cliente cadastrado.';
  end if;
  if not exists (select 1 from public.clientes
                  where id = v_cliente_id and user_id = v_user_id) then
    raise exception 'Cliente não encontrado nesta loja.';
  end if;
  if v_total <= 0 then
    raise exception 'Valor da venda inválido.';
  end if;
  if v_entrada < 0 or v_entrada >= v_total then
    raise exception 'Entrada precisa ser menor que o total da venda.';
  end if;
  if v_entrada > 0 and (v_forma_entrada is null
      or v_forma_entrada not in ('pix','dinheiro','debito','credito')) then
    raise exception 'Informe como a entrada foi paga.';
  end if;
  if v_num_parcelas < 1 or v_num_parcelas > 24 then
    raise exception 'Informe o número de parcelas (1 a 24).';
  end if;
  if v_primeira is null then
    raise exception 'Informe o vencimento da primeira parcela.';
  end if;

  v_restante := round(v_total - v_entrada, 2);

  -- baixa de estoque com trava na linha (sem sobrescrever venda simultânea)
  for v_item in select * from jsonb_array_elements(coalesce(p_payload->'produtos', '[]'::jsonb))
  loop
    if nullif(v_item->>'estoque_id', '') is null then
      continue;
    end if;
    select id, tamanhos into v_estoque
      from public.estoque
     where id = (v_item->>'estoque_id')::uuid and user_id = v_user_id
     for update;
    if not found or v_estoque.tamanhos is null then
      continue;
    end if;
    v_tamanhos := v_estoque.tamanhos;
    v_qtd := greatest(coalesce((v_item->>'qtd')::integer, 1), 1);
    v_idx := null;
    for i in 0 .. jsonb_array_length(v_tamanhos) - 1 loop
      if lower(coalesce(v_tamanhos->i->>'tamanho', ''))
         = lower(coalesce(v_item->>'tamanho', '')) then
        v_idx := i;
        exit;
      end if;
    end loop;
    if v_idx is null then
      -- sem tamanho casado: primeiro tamanho com saldo (comportamento atual)
      for i in 0 .. jsonb_array_length(v_tamanhos) - 1 loop
        if coalesce((v_tamanhos->i->>'qtd')::integer, 0) > 0 then
          v_idx := i;
          exit;
        end if;
      end loop;
    end if;
    if v_idx is not null then
      v_tamanhos := jsonb_set(
        v_tamanhos,
        array[v_idx::text, 'qtd'],
        to_jsonb(greatest(coalesce((v_tamanhos->v_idx->>'qtd')::integer, 0) - v_qtd, 0))
      );
      update public.estoque set tamanhos = v_tamanhos where id = v_estoque.id;
    end if;
  end loop;

  -- venda: no caixa entra só a entrada agora; parcelas entram ao receber
  insert into public.vendas (
    user_id, cliente_id, cliente_nome, valor, data_venda, forma_pagamento,
    caixa_id, presente, tipo_presente, obs_presente, presente_tamanho,
    para_dependente_id, para_dependente_nome, cpf_nota, produtos
  ) values (
    v_user_id, v_cliente_id,
    coalesce(nullif(trim(p_payload->>'cliente_nome'), ''), 'Avulso'),
    v_entrada,
    coalesce(nullif(p_payload->>'data_venda', ''),
             (now() at time zone 'America/Sao_Paulo')::date::text),
    'crediario',
    nullif(p_payload->>'caixa_id', '')::uuid,
    coalesce((p_payload->>'presente')::boolean, false),
    nullif(p_payload->>'tipo_presente', ''),
    nullif(p_payload->>'obs_presente', ''),
    nullif(p_payload->>'presente_tamanho', ''),
    nullif(p_payload->>'para_dependente_id', '')::uuid,
    nullif(p_payload->>'para_dependente_nome', ''),
    nullif(p_payload->>'cpf_nota', ''),
    coalesce(p_payload->'produtos', '[]'::jsonb)
  ) returning id into v_venda_id;

  -- haver usado nesta compra (livro-razão; trigger recalcula o saldo)
  if coalesce((p_payload->>'haver_usado')::numeric, 0) > 0 then
    insert into public.cliente_creditos
      (user_id, cliente_id, venda_id, valor, tipo, descricao)
    values
      (v_user_id, v_cliente_id, v_venda_id,
       -round((p_payload->>'haver_usado')::numeric, 2), 'uso',
       'Usado em compra no crediário');
  end if;

  insert into public.crediario
    (user_id, venda_id, cliente_id, cliente_nome, valor_total,
     valor_entrada, forma_entrada, num_parcelas, status)
  values
    (v_user_id, v_venda_id, v_cliente_id,
     coalesce(nullif(trim(p_payload->>'cliente_nome'), ''), 'Avulso'),
     v_total, v_entrada, v_forma_entrada, v_num_parcelas, 'aberto')
  returning id into v_crediario_id;

  -- parcelas: última absorve os centavos, vencimento preso ao fim do mês
  v_base := floor(v_restante / v_num_parcelas * 100) / 100;
  for i in 1 .. v_num_parcelas loop
    v_vencimento := (v_primeira + ((i - 1) || ' months')::interval)::date;
    v_dia := extract(day from v_primeira)::integer;
    v_ultimo_dia := extract(day from
      (date_trunc('month', v_primeira + ((i - 1) || ' months')::interval)
       + interval '1 month - 1 day'))::integer;
    if v_dia > v_ultimo_dia then
      v_vencimento := (date_trunc('month', v_primeira + ((i - 1) || ' months')::interval)
        + ((v_ultimo_dia - 1) || ' days')::interval)::date;
    end if;
    insert into public.parcelas_crediario
      (user_id, crediario_id, numero, valor, valor_pago, data_vencimento, pago)
    values
      (v_user_id, v_crediario_id, i,
       case when i = v_num_parcelas
            then round(v_restante - v_base * (v_num_parcelas - 1), 2)
            else v_base end,
       0, v_vencimento, false);
  end loop;

  return jsonb_build_object(
    'venda_id', v_venda_id,
    'crediario_id', v_crediario_id
  );
end;
$$;

revoke all on function public.registrar_venda_crediario(jsonb)
  from public, anon;
grant execute on function public.registrar_venda_crediario(jsonb)
  to authenticated;
