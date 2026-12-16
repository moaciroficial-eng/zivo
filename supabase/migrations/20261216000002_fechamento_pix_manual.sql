-- Fechamento do agente vendedor: atendimento manual, Pix da loja e
-- comprovante com conferência do dono. Aditiva e idempotente.
-- NÃO aplicar sem aprovação do dono (preview compartilha o banco de
-- produção; o código degrada sem estas colunas).
--
-- 1) Atender manualmente: estado explícito por conversa. Humano no
--    comando = agente parado até devolver pra Muse.
alter table public.whatsapp_contatos
  add column if not exists atendimento_modo text not null default 'muse',
  add column if not exists atendimento_assumido_em timestamptz,
  add column if not exists atendimento_devolvido_em timestamptz;
do $$ begin
  alter table public.whatsapp_contatos
    add constraint whatsapp_contatos_atendimento_modo_check
    check (atendimento_modo in ('muse', 'humano'));
exception when duplicate_object then null; end $$;

-- 2) Pix da loja: quem preenche é o dono em Configurações da Loja.
--    Nenhuma chave fica em código. Servidor injeta no fechamento.
alter table public.loja_config
  add column if not exists pix_chave text,
  add column if not exists pix_nome_recebedor text,
  add column if not exists pix_tipo text,
  add column if not exists pix_ativo boolean not null default false;
do $$ begin
  alter table public.loja_config
    add constraint loja_config_pix_tipo_check
    check (pix_tipo is null or pix_tipo in ('cnpj','cpf','telefone','email','aleatoria'));
exception when duplicate_object then null; end $$;

-- 3) Rascunho: origem/contato + estados do Pix + comprovante único.
alter table public.agente_venda_rascunhos
  add column if not exists contato_id uuid references public.whatsapp_contatos(id) on delete set null,
  add column if not exists origem text,
  add column if not exists pix_estado text,
  add column if not exists pix_valor_esperado numeric(12,2),
  add column if not exists pix_valor_lido numeric(12,2),
  add column if not exists pix_comprovante_mensagem_id uuid references public.whatsapp_mensagens(id) on delete set null,
  add column if not exists pix_comprovante_url text,
  add column if not exists pix_comprovante_hash text,
  add column if not exists pix_dono_conferiu_em timestamptz;
do $$ begin
  alter table public.agente_venda_rascunhos
    add constraint agente_rascunho_pix_estado_check
    check (pix_estado is null or pix_estado in (
      'aguardando_envio_pix','aguardando_comprovante',
      'aguardando_dono_conferir_pix','dono_confirmou_pagamento'));
exception when duplicate_object then null; end $$;
create unique index if not exists agente_rascunho_comprovante_msg_idx
  on public.agente_venda_rascunhos (pix_comprovante_mensagem_id)
  where pix_comprovante_mensagem_id is not null;
create unique index if not exists agente_rascunho_comprovante_hash_idx
  on public.agente_venda_rascunhos (user_id, pix_comprovante_hash)
  where pix_comprovante_hash is not null;

-- 4) Venda: origem/contato pra mensurar venda da inteligência.
alter table public.vendas
  add column if not exists origem text,
  add column if not exists contato_id uuid references public.whatsapp_contatos(id) on delete set null;

-- 5) RPC de confirmação: mesma transação de antes + trava do Pix do
--    agente e origem/contato gravados na venda/auditoria.
create or replace function public.confirmar_agente_venda(p_user_id uuid, p_rascunho_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  item jsonb;
  produto record;
  tam jsonb;
  novo_tamanhos jsonb;
  achou boolean;
  cliente_id_final uuid;
  caixa_id_final uuid;
  venda_id_final uuid;
  total numeric(12,2);
  entrada numeric(12,2);
  restante numeric(12,2);
  num_parcelas int;
  valor_base numeric(12,2);
  i int;
  vencimento date;
  crediario_id_final uuid;
begin
  select * into r from public.agente_venda_rascunhos
   where id = p_rascunho_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'Rascunho não encontrado nesta loja.';
  end if;
  if r.status = 'confirmado' and r.venda_id is not null then
    return jsonb_build_object('venda_id', r.venda_id, 'repetido', true);
  end if;
  if r.expira_em < now() then
    update public.agente_venda_rascunhos set status = 'expirado' where id = r.id;
    raise exception 'Rascunho expirado. Monte a venda de novo.';
  end if;

  -- Fechamento Pix do agente: comprovante não confirma. Só o registro
  -- explícito do dono conferindo a conta libera baixar estoque.
  if r.payload->>'forma_pagamento' = 'pix'
     and (r.payload->>'origem' = 'whatsapp_muse' or r.payload->>'contato_id' is not null)
     and coalesce(r.pix_estado, r.payload->>'pix_estado', '') <> 'dono_confirmou_pagamento' then
    raise exception 'Venda Pix do agente aguardando o dono conferir se caiu na conta.';
  end if;

  total := (r.payload->>'total')::numeric;
  if total is null or total <= 0 then
    raise exception 'Total da venda inválido.';
  end if;

  -- Cliente: existente precisa ser da mesma loja; novo é cadastrado.
  cliente_id_final := nullif(r.payload->>'cliente_id', '')::uuid;
  if cliente_id_final is not null then
    perform 1 from public.clientes where id = cliente_id_final and user_id = p_user_id;
    if not found then
      raise exception 'Cliente não encontrado nesta loja.';
    end if;
  elsif coalesce(r.payload->>'cliente_nome', 'Avulso') <> 'Avulso' then
    insert into public.clientes (user_id, nome, telefone)
    values (p_user_id, r.payload->>'cliente_nome', nullif(r.payload->>'cliente_telefone', ''))
    returning id into cliente_id_final;
  end if;

  -- Estoque: trava cada produto, confere tamanho/quantidade e baixa.
  for item in select * from jsonb_array_elements(r.payload->'itens') loop
    select * into produto from public.estoque
     where id = (item->>'estoque_id')::uuid and user_id = p_user_id
     for update;
    if not found then
      raise exception 'Produto não encontrado nesta loja: %', item->>'nome';
    end if;
    if coalesce(produto.status, 'disponivel') = 'vendido' then
      raise exception 'Produto já vendido: %', produto.nome;
    end if;
    achou := false;
    novo_tamanhos := '[]'::jsonb;
    for tam in select * from jsonb_array_elements(coalesce(produto.tamanhos, '[]'::jsonb)) loop
      if lower(regexp_replace(tam->>'tamanho', '[^a-zA-Z0-9]', '', 'g'))
         = lower(regexp_replace(item->>'tamanho', '[^a-zA-Z0-9]', '', 'g')) then
        achou := true;
        if coalesce((tam->>'qtd')::int, 0) < (item->>'quantidade')::int then
          raise exception 'Estoque insuficiente: % tamanho % tem % e a venda pede %.',
            produto.nome, item->>'tamanho', coalesce((tam->>'qtd')::int, 0), item->>'quantidade';
        end if;
        tam := jsonb_set(tam, '{qtd}', to_jsonb((tam->>'qtd')::int - (item->>'quantidade')::int));
      end if;
      novo_tamanhos := novo_tamanhos || jsonb_build_array(tam);
    end loop;
    if not achou then
      raise exception 'Tamanho % não existe em %.', item->>'tamanho', produto.nome;
    end if;
    update public.estoque set tamanhos = novo_tamanhos where id = produto.id;
  end loop;

  select id into caixa_id_final from public.caixas
   where user_id = p_user_id and status = 'aberto'
   order by data_abertura desc limit 1;

  entrada := coalesce((r.payload->>'entrada')::numeric, 0);
  insert into public.vendas (
    user_id, cliente_id, cliente_nome, valor, data_venda,
    forma_pagamento, caixa_id, cpf_nota, produtos, origem, contato_id
  ) values (
    p_user_id,
    cliente_id_final,
    coalesce(r.payload->>'cliente_nome', 'Avulso'),
    case when r.payload->>'forma_pagamento' = 'crediario' then entrada else total end,
    r.payload->>'data_venda',
    r.payload->>'forma_pagamento',
    caixa_id_final,
    nullif(r.payload->>'cpf_nota', ''),
    (select jsonb_agg(jsonb_build_object(
       'nome', trim((it->>'nome') || ' ' || (it->>'tamanho')
         || case when it->>'marca' is not null then ' (' || (it->>'marca') || ')' else '' end),
       'tamanho', it->>'tamanho',
       'qtd', (it->>'quantidade')::int,
       'preco_unitario', (it->>'preco_unitario')::numeric,
       'desconto', nullif((it->>'desconto_percentual')::numeric, 0),
       'estoque_id', it->>'estoque_id'
     )) from jsonb_array_elements(r.payload->'itens') it),
    coalesce(r.payload->>'origem', 'foto-etiquetas'),
    nullif(r.payload->>'contato_id', '')::uuid
  ) returning id into venda_id_final;

  if r.payload->>'forma_pagamento' = 'crediario' then
    num_parcelas := (r.payload->>'parcelas')::int;
    restante := total - entrada;
    if cliente_id_final is null then
      raise exception 'Crediário exige cliente identificado.';
    end if;
    if num_parcelas < 1 or num_parcelas > 24 or restante <= 0 then
      raise exception 'Crediário inválido (parcelas ou restante).';
    end if;
    insert into public.crediario (
      user_id, venda_id, cliente_id, cliente_nome,
      valor_total, valor_entrada, num_parcelas, status
    ) values (
      p_user_id, venda_id_final, cliente_id_final,
      coalesce(r.payload->>'cliente_nome', 'Avulso'),
      total, entrada, num_parcelas, 'aberto'
    ) returning id into crediario_id_final;

    valor_base := floor(restante / num_parcelas * 100) / 100;
    for i in 1..num_parcelas loop
      vencimento := ((r.payload->>'primeira_parcela')::date + ((i - 1) || ' months')::interval)::date;
      -- Preso ao fim do mês: 31/jan -> 28/fev, sem pular fevereiro.
      if extract(day from vencimento) < extract(day from (r.payload->>'primeira_parcela')::date)
         and extract(day from (r.payload->>'primeira_parcela')::date) > 28 then
        vencimento := (date_trunc('month', vencimento) + interval '1 month - 1 day')::date;
      end if;
      insert into public.parcelas_crediario (
        user_id, crediario_id, numero, valor, data_vencimento, pago
      ) values (
        p_user_id, crediario_id_final, i,
        case when i = num_parcelas then restante - valor_base * (num_parcelas - 1) else valor_base end,
        vencimento, false
      );
    end loop;
  end if;

  update public.agente_venda_rascunhos
     set status = 'confirmado', venda_id = venda_id_final, confirmado_em = now()
   where id = r.id;

  insert into public.agente_auditoria (user_id, agente, acao, rascunho_id, venda_id, detalhe)
  values (p_user_id, 'claude', 'venda_lancada', r.id, venda_id_final,
          jsonb_build_object(
            'origem', coalesce(r.payload->>'origem', 'foto-etiquetas'),
            'contato_id', r.payload->>'contato_id',
            'pix_comprovante_mensagem_id', r.payload->>'pix_comprovante_mensagem_id',
            'pix_dono_conferiu_em', r.payload->>'pix_dono_conferiu_em',
            'total', total));

  return jsonb_build_object('venda_id', venda_id_final, 'repetido', false);
end;
$$;

revoke all on function public.confirmar_agente_venda(uuid, uuid) from public, anon, authenticated;
grant execute on function public.confirmar_agente_venda(uuid, uuid) to service_role;
