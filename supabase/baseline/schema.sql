-- =====================================================================
-- Terny — BASELINE DE SCHEMA (snapshot de produção pós-Fase 5, frente limpezas/docs)
-- Gerado em 2026-12-26 a partir dos catálogos do Supabase de produção
-- (projeto zivo-projection, ref hpaiihfbrvldfxjueeaw), somente leitura.
-- Contém SOMENTE estrutura: nenhum dado, nenhum segredo.
--
-- Para que serve: recriar o schema atual num banco NOVO e vazio
-- (projeto Supabase de teste ou Postgres local com o stub de
-- tests/db/stub-supabase.sql). NÃO aplicar em produção: lá os objetos
-- já existem e este arquivo falharia de propósito (sem IF NOT EXISTS
-- nas tabelas, pra não mascarar divergência).
--
-- Procedimento completo: supabase/baseline/README.md
-- Estado retratado: 54 tabelas, 608 colunas, RLS em 54/54, 74 policies
-- em public + 15 em storage.objects, pós-Fase 5 (migrations até
-- 20261226000006 aplicadas e registradas; 20 no registro).
-- Num banco novo: aplicar ESTA baseline e depois só migrations
-- posteriores a 20261226000006. Não replayar as antigas.
-- =====================================================================

begin;

-- Extensões usadas pelo schema public (pg_stat_statements e
-- supabase_vault são da plataforma Supabase, não do app).
-- Tolerante: o schema só usa gen_random_uuid() (núcleo do Postgres
-- 13+); as extensões existem em produção mas não são exigidas aqui.
do $$ begin
  create extension if not exists pgcrypto;
exception when others then raise notice 'pgcrypto indisponivel, seguindo';
end $$;
do $$ begin
  create extension if not exists "uuid-ossp";
exception when others then raise notice 'uuid-ossp indisponivel, seguindo';
end $$;

create table public."admin_audit_logs" (
  "id" uuid default gen_random_uuid() not null,
  "ator_email" text,
  "acao" text not null,
  "alvo_user_id" uuid,
  "detalhe" jsonb,
  "criado_em" timestamp with time zone default now() not null
);

create table public."agente_auditoria" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "agente" text default 'claude'::text not null,
  "acao" text not null,
  "rascunho_id" uuid,
  "venda_id" uuid,
  "detalhe" jsonb default '{}'::jsonb not null,
  "criado_em" timestamp with time zone default now() not null
);

create table public."agente_conversa_estado" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "tarefa_id" uuid not null,
  "contato_id" uuid not null,
  "status" text default 'iniciando'::text not null,
  "dados_coletados" jsonb default '{}'::jsonb not null,
  "historico" jsonb default '[]'::jsonb not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."agente_logs" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "agente_id" uuid not null,
  "contato_id" uuid,
  "acao" text not null,
  "resultado" jsonb,
  "erro" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."agente_sugestoes" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "tipo" text not null,
  "titulo" text not null,
  "descricao" text not null,
  "acao" jsonb,
  "prioridade" integer default 2,
  "status" text default 'pendente'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "resolvida_em" timestamp with time zone
);

create table public."agente_tarefas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "titulo" text not null,
  "instrucao" text not null,
  "tipo" text default 'personalizado'::text not null,
  "status" text default 'ativa'::text not null,
  "total" integer default 0 not null,
  "concluidos" integer default 0 not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."agente_venda_rascunhos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "status" text default 'aguardando_confirmacao'::text not null,
  "payload" jsonb not null,
  "resumo" text not null,
  "avisos" jsonb default '[]'::jsonb not null,
  "resultado" jsonb default '{}'::jsonb not null,
  "venda_id" uuid,
  "chave_idempotencia" text,
  "criado_em" timestamp with time zone default now() not null,
  "confirmado_em" timestamp with time zone,
  "expira_em" timestamp with time zone default (now() + '7 days'::interval) not null,
  "contato_id" uuid,
  "origem" text,
  "pix_estado" text,
  "pix_valor_esperado" numeric(12,2),
  "pix_valor_lido" numeric(12,2),
  "pix_comprovante_mensagem_id" uuid,
  "pix_comprovante_url" text,
  "pix_comprovante_hash" text,
  "pix_dono_conferiu_em" timestamp with time zone
);

create table public."agentes" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "tipo" text not null,
  "nome" text not null,
  "descricao" text,
  "ativo" boolean default true not null,
  "ultima_execucao" timestamp with time zone,
  "total_execucoes" integer default 0 not null,
  "config" jsonb default '{}'::jsonb not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."alertas_estoque" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "estoque_id" uuid,
  "tipo" text default 'critico'::text not null,
  "mensagem" text not null,
  "resolvido" boolean default false not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."aniversario_cupons" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "cliente_id" uuid not null,
  "ano" integer not null,
  "validade" date not null,
  "desconto" integer default 40 not null,
  "msg_pre_enviada" boolean default false,
  "msg_dia_enviada" boolean default false,
  "msg_lembrete_enviada" boolean default false,
  "created_at" timestamp with time zone default now()
);

create table public."app_erros" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid,
  "rota" text,
  "mensagem" text,
  "stack" text,
  "contexto" jsonb,
  "criado_em" timestamp with time zone default now() not null
);

create table public."assinatura_eventos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "tipo" text not null,
  "detalhe" jsonb,
  "criado_em" timestamp with time zone default now() not null
);

create table public."assinaturas" (
  "user_id" uuid not null,
  "plano" text,
  "status" text default 'trial'::text not null,
  "trial_ate" timestamp with time zone default (now() + '14 days'::interval) not null,
  "gateway" text,
  "gateway_sub_id" text,
  "proximo_vencimento" timestamp with time zone,
  "criado_em" timestamp with time zone default now() not null,
  "atualizado_em" timestamp with time zone default now() not null,
  "organization_id" uuid,
  "isento" boolean default false not null,
  "suspensa_em" timestamp with time zone,
  "cancelada_em" timestamp with time zone,
  "ultimo_aviso_em" timestamp with time zone
);

create table public."atendimento_escalacoes" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "contato_id" uuid not null,
  "pergunta" text not null,
  "status" text default 'pendente'::text not null,
  "agente_msg" text,
  "resposta_owner" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."biblioteca_fotos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "url" text not null,
  "storage_path" text not null,
  "modelo" text not null,
  "marca" text,
  "estoque_ids" uuid[] default '{}'::uuid[],
  "created_at" timestamp with time zone default now(),
  "status_foto" text default 'pronta'::text not null,
  "url_original" text,
  "storage_path_original" text,
  "melhorada_em" timestamp with time zone,
  "fotos_referencia" jsonb default '[]'::jsonb not null
);

create table public."caixas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "data_abertura" timestamp with time zone default now() not null,
  "troco_inicial" numeric(12,2) default 0 not null,
  "data_fechamento" timestamp with time zone,
  "total_vendas" numeric(12,2),
  "resumo_pagamentos" jsonb,
  "valor_esperado" numeric(12,2),
  "valor_contado" numeric(12,2),
  "diferenca" numeric(12,2),
  "observacoes" text,
  "status" text default 'aberto'::text not null,
  "created_at" timestamp with time zone default now()
);

create table public."campanha_leads" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "campanha_id" uuid not null,
  "contato_id" uuid,
  "cliente_id" uuid,
  "phone" text not null,
  "nome" text,
  "status" text default 'novo'::text not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."campanhas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "nome" text not null,
  "tipo" text default 'interna'::text not null,
  "produto_marca" text,
  "objetivo" text,
  "segmento_descricao" text,
  "copy_whatsapp" text,
  "copy_meta_ads" text,
  "roteiro" text,
  "link_rastreamento" text,
  "status" text default 'rascunho'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "intensidade" text,
  "desconto" text,
  "com_foto" boolean default false,
  "publico_criterio" text
);

create table public."chat_ia_mensagens" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "role" text not null,
  "content" text not null,
  "created_at" timestamp with time zone default now()
);

create table public."cliente_creditos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "cliente_id" uuid not null,
  "valor" numeric(10,2) not null,
  "tipo" text default 'manual'::text not null,
  "descricao" text,
  "venda_id" uuid,
  "created_at" timestamp with time zone default now() not null
);

create table public."clientes" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "nome" text not null,
  "telefone" text,
  "email" text,
  "tamanho_camiseta" text,
  "tamanho_calca" text,
  "tamanho_tenis" text,
  "data_nascimento" text,
  "dia_pagamento" integer,
  "observacoes" text,
  "created_at" timestamp with time zone default now() not null,
  "genero" text,
  "dependentes" jsonb default '[]'::jsonb,
  "saldo_credito" numeric(10,2) default 0 not null,
  "cpf" text,
  "compra_para" text,
  "limite_crediario" numeric(12,2)
);

create table public."clube_membros" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "email" text not null,
  "nome" text,
  "telefone" text,
  "cliente_id" uuid,
  "criado_em" timestamp with time zone default now()
);

create table public."clube_pedidos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "estoque_id" uuid,
  "produto_nome" text,
  "tamanho" text,
  "valor" numeric,
  "email_membro" text,
  "status" text default 'pendente'::text,
  "mp_preference_id" text,
  "mp_payment_id" text,
  "criado_em" timestamp with time zone default now(),
  "itens" jsonb
);

create table public."conhecimento" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "categoria" text default 'geral'::text not null,
  "titulo" text not null,
  "conteudo" text not null,
  "ativo" boolean default true not null,
  "fonte" text default 'manual'::text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."contato_insights" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "contato_id" uuid not null,
  "cliente_id" uuid,
  "marcas_interesse" text[],
  "tamanhos" text[],
  "ocasioes" text[],
  "perfil_compra" text,
  "temperatura" text,
  "resumo" text,
  "ultima_analise" timestamp with time zone,
  "mensagens_analisadas" integer default 0 not null,
  "raw" jsonb default '{}'::jsonb not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "marcas_favoritas" jsonb default '[]'::jsonb,
  "marca_principal" text,
  "fidelidade_marca" text default 'sem_historico'::text,
  "ultima_compra" date,
  "total_gasto" numeric(10,2) default 0,
  "qtd_compras" integer default 0,
  "ticket_medio" numeric(10,2) default 0,
  "dias_sem_comprar" integer,
  "classificacao" text default 'novo'::text,
  "tendencia" text default 'estavel'::text,
  "ritmo_compra_dias" integer,
  "mes_pico" text,
  "gift_buyer_score" integer default 0
);

create table public."crediario" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "venda_id" uuid,
  "cliente_id" uuid,
  "cliente_nome" text default 'Avulso'::text not null,
  "valor_total" numeric(12,2) not null,
  "valor_entrada" numeric(12,2) default 0 not null,
  "num_parcelas" integer not null,
  "status" text default 'aberto'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "forma_entrada" text
);

create table public."crediario_pagamentos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "crediario_id" uuid not null,
  "parcela_id" uuid,
  "cliente_id" uuid,
  "grupo_id" uuid default gen_random_uuid() not null,
  "valor" numeric(12,2) not null,
  "forma_pagamento" text default 'outros'::text not null,
  "data_pagamento" date not null,
  "registrado_em" timestamp with time zone default now() not null,
  "recebido_por" text,
  "venda_id" uuid,
  "observacao" text,
  "estornado_em" timestamp with time zone,
  "estorno_motivo" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."disparo_template_envios" (
  "id" uuid default gen_random_uuid() not null,
  "disparo_id" uuid not null,
  "user_id" uuid not null,
  "cliente_id" uuid,
  "contato_id" uuid,
  "phone" text not null,
  "nome" text,
  "variaveis" jsonb,
  "status" text default 'pendente'::text not null,
  "motivo_falha" text,
  "message_id" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."disparo_templates" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "template_name" text not null,
  "variaveis_extra" jsonb,
  "filtro" jsonb,
  "total_destinatarios" integer default 0 not null,
  "status" text default 'rascunho'::text not null,
  "agendado_para" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null
);

create table public."estoque" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "nome" text not null,
  "marca" text,
  "codigo_produto" text,
  "cor" text,
  "categoria" text default 'outros'::text not null,
  "tamanhos" jsonb default '[]'::jsonb not null,
  "preco_custo" numeric(12,2),
  "preco_venda" numeric(12,2),
  "ncm" text,
  "cfop" text,
  "icms" text,
  "pis" text,
  "cofins" text,
  "cest" text,
  "created_at" timestamp with time zone default now() not null,
  "status" text default 'disponivel'::text not null,
  "nfe_grupo_id" uuid,
  "condicional_com" text,
  "condicional_tel" text,
  "condicional_desde" timestamp with time zone,
  "codigo_barras" text,
  "data_entrada" date default CURRENT_DATE,
  "genero" text,
  "manga" text,
  "oportunidade" boolean default false,
  "preco_oportunidade" numeric,
  "combo" boolean default false,
  "combo_texto" text,
  "clube_tamanhos" text[],
  "nome_amigavel" text,
  "preco_promocional" numeric(12,2),
  "promocao_valida_until" date
);

create table public."eventos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "nome" text not null,
  "data" text not null,
  "descricao" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."gerente_mensagens" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "papel" text not null,
  "conteudo" text not null,
  "tarefa_id" uuid,
  "created_at" timestamp with time zone default now() not null
);

create table public."inteligencia_acoes" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "cliente_id" uuid not null,
  "mensagem" text,
  "enviada_em" timestamp with time zone default now()
);

create table public."loja_config" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "horario" text default 'Manhã: 9h às 12h | Tarde: 14h às 19h'::text not null,
  "endereco" text,
  "owner_phone" text,
  "info_extra" text,
  "ativo" boolean default true not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "proativo_ultimo_run" timestamp with time zone,
  "proativo_ativo" boolean default true,
  "nome_loja" text,
  "desconto_aniversario" integer default 40,
  "vende_tenis" boolean default true,
  "vende_feminino" boolean default false,
  "processamento_ativo" boolean default true not null,
  "whatsapp_provider" text default 'zapi'::text not null,
  "meta_phone_number_id" text,
  "meta_access_token" text,
  "meta_waba_id" text,
  "modo_pin_hash" text,
  "clube_ativo" boolean default false,
  "clube_slug" text,
  "clube_cadastro_aberto" boolean default true,
  "logo_url" text,
  "clube_como_comprar" text,
  "mp_access_token" text,
  "clube_dominio" text,
  "fiscal_ativo" boolean default false,
  "fiscal_cnpj" text,
  "fiscal_razao_social" text,
  "fiscal_ie" text,
  "fiscal_regime" text default 'simples'::text,
  "fiscal_csc" text,
  "fiscal_csc_id" text,
  "fiscal_ambiente" text default 'homologacao'::text,
  "fiscal_cep" text,
  "fiscal_logradouro" text,
  "fiscal_numero" text,
  "fiscal_bairro" text,
  "fiscal_municipio" text,
  "fiscal_uf" text,
  "fiscal_cod_municipio" text,
  "fiscal_cert_path" text,
  "fiscal_cert_senha" text,
  "fiscal_cert_validade" date,
  "pix_chave" text,
  "pix_nome_recebedor" text,
  "pix_tipo" text,
  "pix_ativo" boolean default false not null,
  "porteiro_ativo" boolean default false not null,
  "porteiro_mensagem" text
);

create table public."loja_segredos" (
  "user_id" uuid not null,
  "meta_access_token" text,
  "fiscal_csc" text,
  "fiscal_cert_senha" text,
  "mp_access_token" text,
  "modo_pin_hash" text,
  "atualizado_em" timestamp with time zone default now() not null
);

create table public."marcas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid,
  "nome" text not null,
  "markup" numeric(10,2) not null,
  "created_at" timestamp with time zone default now() not null,
  "apelidos" text[] default '{}'::text[] not null,
  "tamanhos" text[]
);

create table public."mensagens_agendadas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "tipo" text default 'pos_venda'::text not null,
  "cliente_id" uuid,
  "venda_id" uuid,
  "enviar_em" timestamp with time zone not null,
  "enviada" boolean default false not null,
  "enviada_em" timestamp with time zone,
  "erro" text,
  "created_at" timestamp with time zone default now() not null,
  "campanha_id" uuid,
  "conteudo" text,
  "foto_url" text
);

create table public."metas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "mes" text not null,
  "ano" integer,
  "meta_faturamento" numeric(12,2),
  "meta_vendas" integer,
  "meta_clientes_novos" integer,
  "observacoes" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "valor_meta" numeric default 0 not null,
  "situacao_financeira" text,
  "dividas_atuais" numeric default 0,
  "despesas_fixas_mensais" numeric default 0,
  "capital_de_giro" numeric default 0,
  "plano" jsonb,
  "plano_gerado_em" timestamp with time zone,
  "plano_vendido_base" numeric,
  "plano_status" text,
  "plano_pedido_em" timestamp with time zone,
  "plano_aprovado_em" timestamp with time zone
);

create table public."notas_fiscais" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "venda_id" uuid,
  "ref" text,
  "ambiente" text,
  "status" text,
  "numero" text,
  "chave" text,
  "url_danfe" text,
  "url_xml" text,
  "mensagem" text,
  "raw" jsonb,
  "atualizado_em" timestamp with time zone default now(),
  "criado_em" timestamp with time zone default now()
);

create table public."ofertas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "contato_id" uuid,
  "cliente_id" uuid,
  "origem_oferta_id" uuid,
  "pecas" jsonb default '[]'::jsonb not null,
  "status" text default 'enviada'::text not null,
  "template_enviado" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."oportunidades_log" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "cliente_id" uuid,
  "produto_id" uuid,
  "marca" text,
  "tipo" text,
  "score" integer,
  "criado_em" timestamp with time zone default now() not null
);

create table public."organization_members" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "user_id" uuid,
  "email" text,
  "role" text default 'member'::text not null,
  "status" text default 'convite'::text not null,
  "convite_token_hash" text,
  "convite_expira_em" timestamp with time zone,
  "convidado_por" uuid,
  "aceito_em" timestamp with time zone,
  "criado_em" timestamp with time zone default now() not null,
  "atualizado_em" timestamp with time zone default now() not null
);

create table public."organizations" (
  "id" uuid default gen_random_uuid() not null,
  "owner_user_id" uuid not null,
  "nome" text default 'Minha loja'::text not null,
  "status" text default 'ativa'::text not null,
  "isento" boolean default false not null,
  "criado_em" timestamp with time zone default now() not null,
  "atualizado_em" timestamp with time zone default now() not null
);

create table public."parcelas_crediario" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "crediario_id" uuid not null,
  "numero" integer not null,
  "valor" numeric(12,2) not null,
  "data_vencimento" date not null,
  "pago" boolean default false not null,
  "data_pagamento" date,
  "created_at" timestamp with time zone default now() not null,
  "valor_pago" numeric(12,2) default 0 not null
);

create table public."permissions" (
  "nome" text not null,
  "descricao" text not null
);

create table public."push_subscriptions" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "endpoint" text not null,
  "p256dh" text not null,
  "auth" text not null,
  "user_agent" text,
  "criado_em" timestamp with time zone default now() not null
);

create table public."rate_limit_buckets" (
  "chave" text not null,
  "janela_inicio" timestamp with time zone default now() not null,
  "contador" integer default 0 not null
);

create table public."relatorios_semanais" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "semana_inicio" date not null,
  "semana_fim" date not null,
  "relatorio" text not null,
  "dados" jsonb,
  "enviado" boolean default false not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."role_permissions" (
  "role" text not null,
  "permission" text not null
);

create table public."roles" (
  "nome" text not null,
  "descricao" text not null
);

create table public."uso_mensal" (
  "user_id" uuid not null,
  "mes" text not null,
  "ia_chamadas" integer default 0 not null,
  "atualizado_em" timestamp with time zone default now() not null
);

create table public."vendas" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "cliente_id" uuid,
  "cliente_nome" text default 'Avulso'::text not null,
  "valor" numeric(12,2) not null,
  "data_venda" text not null,
  "produtos" jsonb default '[]'::jsonb not null,
  "created_at" timestamp with time zone default now() not null,
  "caixa_id" uuid,
  "forma_pagamento" text,
  "presente" boolean default false,
  "tipo_presente" text,
  "obs_presente" text,
  "presente_tamanho" text,
  "para_dependente_nome" text,
  "para_dependente_id" text,
  "cpf_nota" text,
  "origem" text,
  "contato_id" uuid
);

create table public."whatsapp_contatos" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "phone" text not null,
  "nome" text,
  "foto_url" text,
  "ultima_mensagem" text,
  "ultima_mensagem_at" timestamp with time zone,
  "nao_lidas" integer default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "jid" text,
  "cliente_id" uuid,
  "funil_etapa" text default 'desconhecido'::text not null,
  "campanha_id" uuid,
  "fotos_pendentes" jsonb default '[]'::jsonb not null,
  "nao_receber" boolean default false not null,
  "atendimento_modo" text default 'muse'::text not null,
  "atendimento_assumido_em" timestamp with time zone,
  "atendimento_devolvido_em" timestamp with time zone
);

create table public."whatsapp_mensagens" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "contato_id" uuid not null,
  "message_id" text,
  "direcao" text not null,
  "tipo" text default 'texto'::text not null,
  "conteudo" text,
  "status" text default 'enviada'::text not null,
  "timestamp" timestamp with time zone default now() not null,
  "raw" jsonb,
  "created_at" timestamp with time zone default now() not null
);

alter table public."admin_audit_logs" add constraint "admin_audit_logs_pkey" PRIMARY KEY (id);
alter table public."agente_auditoria" add constraint "agente_auditoria_pkey" PRIMARY KEY (id);
alter table public."agente_conversa_estado" add constraint "agente_conversa_estado_pkey" PRIMARY KEY (id);
alter table public."agente_conversa_estado" add constraint "agente_conversa_estado_tarefa_id_contato_id_key" UNIQUE (tarefa_id, contato_id);
alter table public."agente_logs" add constraint "agente_logs_pkey" PRIMARY KEY (id);
alter table public."agente_sugestoes" add constraint "agente_sugestoes_pkey" PRIMARY KEY (id);
alter table public."agente_tarefas" add constraint "agente_tarefas_pkey" PRIMARY KEY (id);
alter table public."agente_venda_rascunhos" add constraint "agente_rascunho_pix_estado_check" CHECK (((pix_estado IS NULL) OR (pix_estado = ANY (ARRAY['aguardando_envio_pix'::text, 'aguardando_comprovante'::text, 'aguardando_dono_conferir_pix'::text, 'dono_confirmou_pagamento'::text]))));
alter table public."agente_venda_rascunhos" add constraint "agente_venda_rascunhos_status_check" CHECK ((status = ANY (ARRAY['aguardando_confirmacao'::text, 'confirmado'::text, 'expirado'::text, 'cancelado'::text])));
alter table public."agente_venda_rascunhos" add constraint "agente_venda_rascunhos_pkey" PRIMARY KEY (id);
alter table public."agentes" add constraint "agentes_pkey" PRIMARY KEY (id);
alter table public."alertas_estoque" add constraint "alertas_estoque_pkey" PRIMARY KEY (id);
alter table public."aniversario_cupons" add constraint "aniversario_cupons_pkey" PRIMARY KEY (id);
alter table public."aniversario_cupons" add constraint "aniversario_cupons_user_id_cliente_id_ano_key" UNIQUE (user_id, cliente_id, ano);
alter table public."app_erros" add constraint "app_erros_pkey" PRIMARY KEY (id);
alter table public."assinatura_eventos" add constraint "assinatura_eventos_pkey" PRIMARY KEY (id);
alter table public."assinaturas" add constraint "assinaturas_status_check" CHECK ((status = ANY (ARRAY['trial'::text, 'ativa'::text, 'inadimplente'::text, 'cancelada'::text, 'suspensa'::text])));
alter table public."assinaturas" add constraint "assinaturas_pkey" PRIMARY KEY (user_id);
alter table public."atendimento_escalacoes" add constraint "atendimento_escalacoes_pkey" PRIMARY KEY (id);
alter table public."biblioteca_fotos" add constraint "biblioteca_fotos_fotos_referencia_check" CHECK (((jsonb_typeof(fotos_referencia) = 'array'::text) AND (jsonb_array_length(fotos_referencia) <= 2)));
alter table public."biblioteca_fotos" add constraint "biblioteca_fotos_status_foto_check" CHECK ((status_foto = ANY (ARRAY['pendente'::text, 'pronta'::text, 'erro'::text])));
alter table public."biblioteca_fotos" add constraint "biblioteca_fotos_pkey" PRIMARY KEY (id);
alter table public."caixas" add constraint "caixas_pkey" PRIMARY KEY (id);
alter table public."campanha_leads" add constraint "campanha_leads_pkey" PRIMARY KEY (id);
alter table public."campanhas" add constraint "campanhas_pkey" PRIMARY KEY (id);
alter table public."campanhas" add constraint "campanhas_link_rastreamento_key" UNIQUE (link_rastreamento);
alter table public."chat_ia_mensagens" add constraint "chat_ia_mensagens_role_check" CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text])));
alter table public."chat_ia_mensagens" add constraint "chat_ia_mensagens_pkey" PRIMARY KEY (id);
alter table public."cliente_creditos" add constraint "cliente_creditos_pkey" PRIMARY KEY (id);
alter table public."clientes" add constraint "clientes_genero_check" CHECK ((genero = ANY (ARRAY['M'::text, 'F'::text])));
alter table public."clientes" add constraint "clientes_pkey" PRIMARY KEY (id);
alter table public."clube_membros" add constraint "clube_membros_pkey" PRIMARY KEY (id);
alter table public."clube_pedidos" add constraint "clube_pedidos_pkey" PRIMARY KEY (id);
alter table public."conhecimento" add constraint "conhecimento_pkey" PRIMARY KEY (id);
alter table public."contato_insights" add constraint "contato_insights_pkey" PRIMARY KEY (id);
alter table public."crediario" add constraint "crediario_pkey" PRIMARY KEY (id);
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_forma_pagamento_check" CHECK ((forma_pagamento = ANY (ARRAY['pix'::text, 'dinheiro'::text, 'debito'::text, 'credito'::text, 'outros'::text])));
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_valor_check" CHECK ((valor > (0)::numeric));
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_pkey" PRIMARY KEY (id);
alter table public."disparo_template_envios" add constraint "disparo_template_envios_pkey" PRIMARY KEY (id);
alter table public."disparo_templates" add constraint "disparo_templates_pkey" PRIMARY KEY (id);
alter table public."estoque" add constraint "estoque_categoria_check" CHECK ((categoria = ANY (ARRAY['camiseta'::text, 'blusa'::text, 'camisa'::text, 'polo'::text, 'regata'::text, 'calca'::text, 'bermuda'::text, 'tenis'::text, 'chinelo'::text, 'cueca'::text, 'meia'::text, 'bone'::text, 'acessorios'::text, 'outros'::text])));
alter table public."estoque" add constraint "estoque_genero_check" CHECK ((genero = ANY (ARRAY['M'::text, 'F'::text, 'U'::text, 'I'::text])));
alter table public."estoque" add constraint "estoque_manga_check" CHECK ((manga = ANY (ARRAY['curta'::text, 'longa'::text])));
alter table public."estoque" add constraint "estoque_pkey" PRIMARY KEY (id);
alter table public."eventos" add constraint "eventos_pkey" PRIMARY KEY (id);
alter table public."gerente_mensagens" add constraint "gerente_mensagens_pkey" PRIMARY KEY (id);
alter table public."inteligencia_acoes" add constraint "inteligencia_acoes_pkey" PRIMARY KEY (id);
alter table public."loja_config" add constraint "loja_config_pix_tipo_check" CHECK (((pix_tipo IS NULL) OR (pix_tipo = ANY (ARRAY['cnpj'::text, 'cpf'::text, 'telefone'::text, 'email'::text, 'aleatoria'::text]))));
alter table public."loja_config" add constraint "loja_config_pkey" PRIMARY KEY (id);
alter table public."loja_config" add constraint "loja_config_user_id_key" UNIQUE (user_id);
alter table public."loja_segredos" add constraint "loja_segredos_pkey" PRIMARY KEY (user_id);
alter table public."marcas" add constraint "marcas_pkey" PRIMARY KEY (id);
alter table public."mensagens_agendadas" add constraint "mensagens_agendadas_pkey" PRIMARY KEY (id);
alter table public."metas" add constraint "metas_plano_status_check" CHECK (((plano_status IS NULL) OR (plano_status = ANY (ARRAY['aguardando_muse'::text, 'aguardando_aprovacao'::text, 'aprovado'::text]))));
alter table public."metas" add constraint "metas_pkey" PRIMARY KEY (id);
alter table public."metas" add constraint "metas_user_id_mes_key" UNIQUE (user_id, mes);
alter table public."notas_fiscais" add constraint "notas_fiscais_pkey" PRIMARY KEY (id);
alter table public."notas_fiscais" add constraint "notas_fiscais_user_id_ref_key" UNIQUE (user_id, ref);
alter table public."ofertas" add constraint "ofertas_status_check" CHECK ((status = ANY (ARRAY['enviada'::text, 'aguardando_resposta'::text, 'cancelada'::text])));
alter table public."ofertas" add constraint "ofertas_pkey" PRIMARY KEY (id);
alter table public."oportunidades_log" add constraint "oportunidades_log_pkey" PRIMARY KEY (id);
alter table public."organization_members" add constraint "organization_members_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text, 'member'::text])));
alter table public."organization_members" add constraint "organization_members_status_check" CHECK ((status = ANY (ARRAY['ativo'::text, 'convite'::text, 'revogado'::text])));
alter table public."organization_members" add constraint "organization_members_pkey" PRIMARY KEY (id);
alter table public."organizations" add constraint "organizations_status_check" CHECK ((status = ANY (ARRAY['ativa'::text, 'bloqueada'::text])));
alter table public."organizations" add constraint "organizations_pkey" PRIMARY KEY (id);
alter table public."organizations" add constraint "organizations_owner_user_id_key" UNIQUE (owner_user_id);
alter table public."parcelas_crediario" add constraint "parcelas_crediario_pkey" PRIMARY KEY (id);
alter table public."permissions" add constraint "permissions_pkey" PRIMARY KEY (nome);
alter table public."push_subscriptions" add constraint "push_subscriptions_pkey" PRIMARY KEY (id);
alter table public."push_subscriptions" add constraint "push_subscriptions_user_id_endpoint_key" UNIQUE (user_id, endpoint);
alter table public."rate_limit_buckets" add constraint "rate_limit_buckets_pkey" PRIMARY KEY (chave);
alter table public."relatorios_semanais" add constraint "relatorios_semanais_pkey" PRIMARY KEY (id);
alter table public."role_permissions" add constraint "role_permissions_pkey" PRIMARY KEY (role, permission);
alter table public."roles" add constraint "roles_pkey" PRIMARY KEY (nome);
alter table public."uso_mensal" add constraint "uso_mensal_pkey" PRIMARY KEY (user_id, mes);
alter table public."vendas" add constraint "vendas_pkey" PRIMARY KEY (id);
alter table public."whatsapp_contatos" add constraint "whatsapp_contatos_atendimento_modo_check" CHECK ((atendimento_modo = ANY (ARRAY['muse'::text, 'humano'::text])));
alter table public."whatsapp_contatos" add constraint "whatsapp_contatos_pkey" PRIMARY KEY (id);
alter table public."whatsapp_contatos" add constraint "whatsapp_contatos_user_id_phone_key" UNIQUE (user_id, phone);
alter table public."whatsapp_mensagens" add constraint "whatsapp_mensagens_direcao_check" CHECK ((direcao = ANY (ARRAY['recebida'::text, 'enviada'::text])));
alter table public."whatsapp_mensagens" add constraint "whatsapp_mensagens_pkey" PRIMARY KEY (id);
alter table public."whatsapp_mensagens" add constraint "whatsapp_mensagens_message_id_key" UNIQUE (message_id);

CREATE INDEX admin_audit_logs_criado_idx ON public.admin_audit_logs USING btree (criado_em DESC);
CREATE INDEX agente_sugestoes_pendentes ON public.agente_sugestoes USING btree (user_id, created_at DESC) WHERE (status = 'pendente'::text);
CREATE UNIQUE INDEX agente_rascunho_comprovante_hash_idx ON public.agente_venda_rascunhos USING btree (user_id, pix_comprovante_hash) WHERE (pix_comprovante_hash IS NOT NULL);
CREATE UNIQUE INDEX agente_rascunho_comprovante_msg_idx ON public.agente_venda_rascunhos USING btree (pix_comprovante_mensagem_id) WHERE (pix_comprovante_mensagem_id IS NOT NULL);
CREATE UNIQUE INDEX agente_rascunho_idempotencia_idx ON public.agente_venda_rascunhos USING btree (user_id, chave_idempotencia) WHERE (chave_idempotencia IS NOT NULL);
CREATE UNIQUE INDEX agentes_user_tipo_idx ON public.agentes USING btree (user_id, tipo);
CREATE INDEX app_erros_criado_idx ON public.app_erros USING btree (criado_em DESC);
CREATE INDEX app_erros_user_idx ON public.app_erros USING btree (user_id);
CREATE INDEX assinatura_eventos_user_idx ON public.assinatura_eventos USING btree (user_id, criado_em DESC);
CREATE INDEX biblioteca_fotos_modelo_idx ON public.biblioteca_fotos USING btree (user_id, modelo);
CREATE INDEX biblioteca_fotos_pendentes_idx ON public.biblioteca_fotos USING btree (user_id, status_foto) WHERE (status_foto = 'pendente'::text);
CREATE INDEX biblioteca_fotos_user_idx ON public.biblioteca_fotos USING btree (user_id);
CREATE INDEX caixas_user_idx ON public.caixas USING btree (user_id);
CREATE INDEX campanhas_user_idx ON public.campanhas USING btree (user_id);
CREATE INDEX chat_ia_mensagens_user_id_created_at_idx ON public.chat_ia_mensagens USING btree (user_id, created_at DESC);
CREATE INDEX cliente_creditos_cliente_idx ON public.cliente_creditos USING btree (cliente_id, created_at DESC);
CREATE INDEX clientes_user_idx ON public.clientes USING btree (user_id);
CREATE UNIQUE INDEX clube_membros_user_email_uidx ON public.clube_membros USING btree (user_id, lower(email));
CREATE UNIQUE INDEX contato_insights_contato_idx ON public.contato_insights USING btree (contato_id);
CREATE UNIQUE INDEX contato_insights_user_cliente_idx ON public.contato_insights USING btree (user_id, cliente_id);
CREATE INDEX contato_insights_user_idx ON public.contato_insights USING btree (user_id);
CREATE INDEX crediario_user_idx ON public.crediario USING btree (user_id);
CREATE INDEX idx_crediario_pagamentos_cliente ON public.crediario_pagamentos USING btree (cliente_id, data_pagamento DESC);
CREATE INDEX idx_crediario_pagamentos_crediario ON public.crediario_pagamentos USING btree (crediario_id, data_pagamento DESC);
CREATE INDEX idx_crediario_pagamentos_grupo ON public.crediario_pagamentos USING btree (grupo_id);
CREATE INDEX disparo_template_envios_disparo_id_idx ON public.disparo_template_envios USING btree (disparo_id);
CREATE INDEX disparo_template_envios_message_id_idx ON public.disparo_template_envios USING btree (message_id);
CREATE INDEX estoque_codigo_barras_idx ON public.estoque USING btree (codigo_barras) WHERE (codigo_barras IS NOT NULL);
CREATE INDEX estoque_user_idx ON public.estoque USING btree (user_id);
CREATE INDEX idx_estoque_nfe_grupo ON public.estoque USING btree (nfe_grupo_id) WHERE (nfe_grupo_id IS NOT NULL);
CREATE INDEX idx_estoque_status ON public.estoque USING btree (user_id, status) WHERE (status = 'aguardando_recebimento'::text);
CREATE INDEX loja_config_ativas_idx ON public.loja_config USING btree (user_id) WHERE (processamento_ativo = true);
CREATE UNIQUE INDEX loja_config_clube_dominio_key ON public.loja_config USING btree (clube_dominio) WHERE (clube_dominio IS NOT NULL);
CREATE INDEX loja_config_meta_phone_idx ON public.loja_config USING btree (meta_phone_number_id) WHERE (meta_phone_number_id IS NOT NULL);
CREATE UNIQUE INDEX loja_config_meta_phone_uidx ON public.loja_config USING btree (meta_phone_number_id) WHERE (meta_phone_number_id IS NOT NULL);
CREATE INDEX mensagens_agendadas_pendentes ON public.mensagens_agendadas USING btree (user_id, enviar_em) WHERE (enviada = false);
CREATE INDEX ofertas_contato_id_idx ON public.ofertas USING btree (contato_id);
CREATE INDEX ofertas_user_id_idx ON public.ofertas USING btree (user_id);
CREATE INDEX oportunidades_log_user_idx ON public.oportunidades_log USING btree (user_id, criado_em);
CREATE INDEX organization_members_email_status_idx ON public.organization_members USING btree (lower(email), status);
CREATE UNIQUE INDEX organization_members_org_email_uidx ON public.organization_members USING btree (organization_id, lower(email)) WHERE (email IS NOT NULL);
CREATE UNIQUE INDEX organization_members_org_user_uidx ON public.organization_members USING btree (organization_id, user_id) WHERE (user_id IS NOT NULL);
CREATE INDEX organization_members_token_idx ON public.organization_members USING btree (convite_token_hash) WHERE (convite_token_hash IS NOT NULL);
CREATE INDEX organization_members_user_status_idx ON public.organization_members USING btree (user_id, status);
CREATE INDEX push_subscriptions_user_idx ON public.push_subscriptions USING btree (user_id);
CREATE INDEX vendas_user_data_idx ON public.vendas USING btree (user_id, data_venda);
CREATE INDEX whatsapp_contatos_user_ts ON public.whatsapp_contatos USING btree (user_id, ultima_mensagem_at DESC NULLS LAST);
CREATE INDEX whatsapp_mensagens_contato_ts ON public.whatsapp_mensagens USING btree (contato_id, "timestamp" DESC);
CREATE INDEX whatsapp_mensagens_user_ts_idx ON public.whatsapp_mensagens USING btree (user_id, "timestamp" DESC);

-- Funções (todas SECURITY DEFINER em produção; ver README sobre search_path)
CREATE OR REPLACE FUNCTION public.checar_limite_plano()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.confirmar_agente_venda(p_user_id uuid, p_rascunho_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.consumir_rate_limit(p_chave text, p_limite integer, p_janela_segundos integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.eh_membro_da_loja(p_owner_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where o.owner_user_id = p_owner_user_id
      and m.user_id = auth.uid()
      and m.status = 'ativo'
  );
$function$;

CREATE OR REPLACE FUNCTION public.eh_membro_da_loja_texto(p_owner text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return public.eh_membro_da_loja(p_owner::uuid) or auth.uid()::text = p_owner;
exception when others then
  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.estornar_pagamento_crediario(p_grupo_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.papel_na_loja(p_owner_user_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.recalcular_saldo_credito()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  alvo uuid := COALESCE(NEW.cliente_id, OLD.cliente_id);
BEGIN
  UPDATE clientes
  SET saldo_credito = COALESCE(
    (SELECT SUM(valor) FROM cliente_creditos WHERE cliente_id = alvo), 0
  )
  WHERE id = alvo;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.receber_crediario(p_crediario_id uuid, p_parcela_id uuid, p_valor numeric, p_forma text, p_data_pagamento date, p_recebido_por text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.registrar_uso_ia(p_user_id uuid, p_mes text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.registrar_venda_crediario(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE TRIGGER trigger_recalcular_saldo_credito AFTER INSERT OR DELETE OR UPDATE ON public.cliente_creditos FOR EACH ROW EXECUTE FUNCTION recalcular_saldo_credito();
CREATE TRIGGER clientes_limite_plano BEFORE INSERT ON public.clientes FOR EACH ROW EXECUTE FUNCTION checar_limite_plano();
CREATE TRIGGER estoque_limite_plano BEFORE INSERT ON public.estoque FOR EACH ROW EXECUTE FUNCTION checar_limite_plano();

-- Chaves estrangeiras (inclui user_id -> auth.users)
alter table public."agente_auditoria" add constraint "agente_auditoria_rascunho_id_fkey" FOREIGN KEY (rascunho_id) REFERENCES agente_venda_rascunhos(id) ON DELETE SET NULL;
alter table public."agente_auditoria" add constraint "agente_auditoria_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."agente_auditoria" add constraint "agente_auditoria_venda_id_fkey" FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE SET NULL;
alter table public."agente_conversa_estado" add constraint "agente_conversa_estado_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE CASCADE;
alter table public."agente_conversa_estado" add constraint "agente_conversa_estado_tarefa_id_fkey" FOREIGN KEY (tarefa_id) REFERENCES agente_tarefas(id) ON DELETE CASCADE;
alter table public."agente_conversa_estado" add constraint "agente_conversa_estado_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."agente_logs" add constraint "agente_logs_agente_id_fkey" FOREIGN KEY (agente_id) REFERENCES agentes(id) ON DELETE CASCADE;
alter table public."agente_logs" add constraint "agente_logs_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE SET NULL;
alter table public."agente_logs" add constraint "agente_logs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."agente_sugestoes" add constraint "agente_sugestoes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."agente_tarefas" add constraint "agente_tarefas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."agente_venda_rascunhos" add constraint "agente_venda_rascunhos_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE SET NULL;
alter table public."agente_venda_rascunhos" add constraint "agente_venda_rascunhos_pix_comprovante_mensagem_id_fkey" FOREIGN KEY (pix_comprovante_mensagem_id) REFERENCES whatsapp_mensagens(id) ON DELETE SET NULL;
alter table public."agente_venda_rascunhos" add constraint "agente_venda_rascunhos_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."agente_venda_rascunhos" add constraint "agente_venda_rascunhos_venda_id_fkey" FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE SET NULL;
alter table public."agentes" add constraint "agentes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."alertas_estoque" add constraint "alertas_estoque_estoque_id_fkey" FOREIGN KEY (estoque_id) REFERENCES estoque(id) ON DELETE CASCADE;
alter table public."alertas_estoque" add constraint "alertas_estoque_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."aniversario_cupons" add constraint "aniversario_cupons_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE;
alter table public."assinaturas" add constraint "assinaturas_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL;
alter table public."assinaturas" add constraint "assinaturas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."atendimento_escalacoes" add constraint "atendimento_escalacoes_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE CASCADE;
alter table public."atendimento_escalacoes" add constraint "atendimento_escalacoes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."biblioteca_fotos" add constraint "biblioteca_fotos_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."campanha_leads" add constraint "campanha_leads_campanha_id_fkey" FOREIGN KEY (campanha_id) REFERENCES campanhas(id) ON DELETE CASCADE;
alter table public."campanha_leads" add constraint "campanha_leads_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."campanha_leads" add constraint "campanha_leads_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE SET NULL;
alter table public."campanha_leads" add constraint "campanha_leads_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."campanhas" add constraint "campanhas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."cliente_creditos" add constraint "cliente_creditos_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE;
alter table public."cliente_creditos" add constraint "cliente_creditos_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."cliente_creditos" add constraint "cliente_creditos_venda_id_fkey" FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE SET NULL;
alter table public."clientes" add constraint "clientes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."conhecimento" add constraint "conhecimento_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."contato_insights" add constraint "contato_insights_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."contato_insights" add constraint "contato_insights_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE CASCADE;
alter table public."contato_insights" add constraint "contato_insights_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."crediario" add constraint "crediario_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."crediario" add constraint "crediario_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."crediario" add constraint "crediario_venda_id_fkey" FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE SET NULL;
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_crediario_id_fkey" FOREIGN KEY (crediario_id) REFERENCES crediario(id) ON DELETE CASCADE;
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_parcela_id_fkey" FOREIGN KEY (parcela_id) REFERENCES parcelas_crediario(id) ON DELETE SET NULL;
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."crediario_pagamentos" add constraint "crediario_pagamentos_venda_id_fkey" FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE SET NULL;
alter table public."disparo_template_envios" add constraint "disparo_template_envios_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."disparo_template_envios" add constraint "disparo_template_envios_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE SET NULL;
alter table public."disparo_template_envios" add constraint "disparo_template_envios_disparo_id_fkey" FOREIGN KEY (disparo_id) REFERENCES disparo_templates(id) ON DELETE CASCADE;
alter table public."disparo_template_envios" add constraint "disparo_template_envios_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."disparo_templates" add constraint "disparo_templates_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."estoque" add constraint "estoque_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."eventos" add constraint "eventos_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."gerente_mensagens" add constraint "gerente_mensagens_tarefa_id_fkey" FOREIGN KEY (tarefa_id) REFERENCES agente_tarefas(id);
alter table public."gerente_mensagens" add constraint "gerente_mensagens_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."inteligencia_acoes" add constraint "inteligencia_acoes_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE;
alter table public."loja_config" add constraint "loja_config_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."loja_segredos" add constraint "loja_segredos_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."marcas" add constraint "marcas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."mensagens_agendadas" add constraint "mensagens_agendadas_campanha_id_fkey" FOREIGN KEY (campanha_id) REFERENCES campanhas(id) ON DELETE CASCADE;
alter table public."mensagens_agendadas" add constraint "mensagens_agendadas_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."mensagens_agendadas" add constraint "mensagens_agendadas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."mensagens_agendadas" add constraint "mensagens_agendadas_venda_id_fkey" FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE CASCADE;
alter table public."metas" add constraint "metas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."notas_fiscais" add constraint "notas_fiscais_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."ofertas" add constraint "ofertas_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."ofertas" add constraint "ofertas_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE SET NULL;
alter table public."ofertas" add constraint "ofertas_origem_oferta_id_fkey" FOREIGN KEY (origem_oferta_id) REFERENCES ofertas(id) ON DELETE SET NULL;
alter table public."ofertas" add constraint "ofertas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."oportunidades_log" add constraint "oportunidades_log_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."organization_members" add constraint "organization_members_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public."organization_members" add constraint "organization_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."organizations" add constraint "organizations_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."parcelas_crediario" add constraint "parcelas_crediario_crediario_id_fkey" FOREIGN KEY (crediario_id) REFERENCES crediario(id) ON DELETE CASCADE;
alter table public."parcelas_crediario" add constraint "parcelas_crediario_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."push_subscriptions" add constraint "push_subscriptions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."relatorios_semanais" add constraint "relatorios_semanais_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."role_permissions" add constraint "role_permissions_permission_fkey" FOREIGN KEY (permission) REFERENCES permissions(nome) ON DELETE CASCADE;
alter table public."role_permissions" add constraint "role_permissions_role_fkey" FOREIGN KEY (role) REFERENCES roles(nome) ON DELETE CASCADE;
alter table public."vendas" add constraint "vendas_caixa_id_fkey" FOREIGN KEY (caixa_id) REFERENCES caixas(id);
alter table public."vendas" add constraint "vendas_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."vendas" add constraint "vendas_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE SET NULL;
alter table public."vendas" add constraint "vendas_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."whatsapp_contatos" add constraint "whatsapp_contatos_campanha_id_fkey" FOREIGN KEY (campanha_id) REFERENCES campanhas(id) ON DELETE SET NULL;
alter table public."whatsapp_contatos" add constraint "whatsapp_contatos_cliente_id_fkey" FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL;
alter table public."whatsapp_contatos" add constraint "whatsapp_contatos_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."whatsapp_mensagens" add constraint "whatsapp_mensagens_contato_id_fkey" FOREIGN KEY (contato_id) REFERENCES whatsapp_contatos(id) ON DELETE CASCADE;

-- RLS ligado em todas as tabelas public
alter table public."admin_audit_logs" enable row level security;
alter table public."agente_auditoria" enable row level security;
alter table public."agente_conversa_estado" enable row level security;
alter table public."agente_logs" enable row level security;
alter table public."agente_sugestoes" enable row level security;
alter table public."agente_tarefas" enable row level security;
alter table public."agente_venda_rascunhos" enable row level security;
alter table public."agentes" enable row level security;
alter table public."alertas_estoque" enable row level security;
alter table public."aniversario_cupons" enable row level security;
alter table public."app_erros" enable row level security;
alter table public."assinatura_eventos" enable row level security;
alter table public."assinaturas" enable row level security;
alter table public."atendimento_escalacoes" enable row level security;
alter table public."biblioteca_fotos" enable row level security;
alter table public."caixas" enable row level security;
alter table public."campanha_leads" enable row level security;
alter table public."campanhas" enable row level security;
alter table public."chat_ia_mensagens" enable row level security;
alter table public."cliente_creditos" enable row level security;
alter table public."clientes" enable row level security;
alter table public."clube_membros" enable row level security;
alter table public."clube_pedidos" enable row level security;
alter table public."conhecimento" enable row level security;
alter table public."contato_insights" enable row level security;
alter table public."crediario" enable row level security;
alter table public."crediario_pagamentos" enable row level security;
alter table public."disparo_template_envios" enable row level security;
alter table public."disparo_templates" enable row level security;
alter table public."estoque" enable row level security;
alter table public."eventos" enable row level security;
alter table public."gerente_mensagens" enable row level security;
alter table public."inteligencia_acoes" enable row level security;
alter table public."loja_config" enable row level security;
alter table public."loja_segredos" enable row level security;
alter table public."marcas" enable row level security;
alter table public."mensagens_agendadas" enable row level security;
alter table public."metas" enable row level security;
alter table public."notas_fiscais" enable row level security;
alter table public."ofertas" enable row level security;
alter table public."oportunidades_log" enable row level security;
alter table public."organization_members" enable row level security;
alter table public."organizations" enable row level security;
alter table public."parcelas_crediario" enable row level security;
alter table public."permissions" enable row level security;
alter table public."push_subscriptions" enable row level security;
alter table public."rate_limit_buckets" enable row level security;
alter table public."relatorios_semanais" enable row level security;
alter table public."role_permissions" enable row level security;
alter table public."roles" enable row level security;
alter table public."uso_mensal" enable row level security;
alter table public."vendas" enable row level security;
alter table public."whatsapp_contatos" enable row level security;
alter table public."whatsapp_mensagens" enable row level security;

-- Policies (public + storage.objects), exatamente como produção
create policy "user_conversa_estado" on public."agente_conversa_estado" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_agente_logs" on public."agente_logs" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_sugestoes" on public."agente_sugestoes" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_tarefas" on public."agente_tarefas" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_agentes" on public."agentes" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "alertas membership" on public."alertas_estoque" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_own_alertas" on public."alertas_estoque" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "owner" on public."aniversario_cupons" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "assinatura_eventos own select" on public."assinatura_eventos" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "assinatura own select" on public."assinaturas" for select to public using (auth.uid() = user_id);
create policy "user_escalacoes" on public."atendimento_escalacoes" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "users own biblioteca_fotos" on public."biblioteca_fotos" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own caixas delete" on public."caixas" for delete to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "Users manage own caixas insert" on public."caixas" for insert to authenticated with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own caixas select" on public."caixas" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own caixas update" on public."caixas" for update to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_campanha_leads" on public."campanha_leads" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_campanhas" on public."campanhas" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "owner" on public."chat_ia_mensagens" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_cliente_creditos delete" on public."cliente_creditos" for delete to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "user_cliente_creditos insert" on public."cliente_creditos" for insert to authenticated with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_cliente_creditos select" on public."cliente_creditos" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_cliente_creditos update" on public."cliente_creditos" for update to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own clientes" on public."clientes" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_own_clube_membros" on public."clube_membros" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_own_clube_pedidos" on public."clube_pedidos" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_own_conhecimento" on public."conhecimento" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_contato_insights" on public."contato_insights" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_crediario delete" on public."crediario" for delete to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "user_crediario insert" on public."crediario" for insert to authenticated with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_crediario select" on public."crediario" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_crediario update" on public."crediario" for update to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_crediario_pagamentos" on public."crediario_pagamentos" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_disparo_template_envios" on public."disparo_template_envios" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_disparo_templates" on public."disparo_templates" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own estoque" on public."estoque" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own eventos" on public."eventos" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_gerente_msgs" on public."gerente_mensagens" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "owner" on public."inteligencia_acoes" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_loja_config delete" on public."loja_config" for delete to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text]));
create policy "user_loja_config insert" on public."loja_config" for insert to authenticated with check (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text]));
create policy "user_loja_config select" on public."loja_config" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_loja_config update" on public."loja_config" for update to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text])) with check (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text]));
create policy "Users manage own marcas" on public."marcas" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_mensagens_agendadas" on public."mensagens_agendadas" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "owner" on public."metas" for all to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text])) with check (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "user_own_metas" on public."metas" for all to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text])) with check (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "nf own" on public."notas_fiscais" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "ofertas_rls" on public."ofertas" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "oplog own delete" on public."oportunidades_log" for delete to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "oplog own insert" on public."oportunidades_log" for insert to authenticated with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "oplog own select" on public."oportunidades_log" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "members select" on public."organization_members" for select to authenticated using ((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM organizations o
  WHERE ((o.id = organization_members.organization_id) AND ((o.owner_user_id = auth.uid()) OR eh_membro_da_loja(o.owner_user_id))))));
create policy "org member select" on public."organizations" for select to authenticated using ((owner_user_id = auth.uid()) OR eh_membro_da_loja(owner_user_id));
create policy "user_parcelas_crediario delete" on public."parcelas_crediario" for delete to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "user_parcelas_crediario insert" on public."parcelas_crediario" for insert to authenticated with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_parcelas_crediario select" on public."parcelas_crediario" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "user_parcelas_crediario update" on public."parcelas_crediario" for update to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "permissions select" on public."permissions" for select to authenticated using true;
create policy "push own delete" on public."push_subscriptions" for delete to public using (auth.uid() = user_id);
create policy "push own insert" on public."push_subscriptions" for insert to public with check (auth.uid() = user_id);
create policy "push own select" on public."push_subscriptions" for select to public using (auth.uid() = user_id);
create policy "push own update" on public."push_subscriptions" for update to public using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "relatorios membership" on public."relatorios_semanais" for select to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "user_own_relatorios" on public."relatorios_semanais" for all to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text])) with check (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "role_permissions select" on public."role_permissions" for select to authenticated using true;
create policy "roles select" on public."roles" for select to authenticated using true;
create policy "uso_mensal own select" on public."uso_mensal" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own vendas delete" on public."vendas" for delete to authenticated using (papel_na_loja(user_id) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]));
create policy "Users manage own vendas insert" on public."vendas" for insert to authenticated with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own vendas select" on public."vendas" for select to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users manage own vendas update" on public."vendas" for update to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users own contatos" on public."whatsapp_contatos" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "Users own mensagens" on public."whatsapp_mensagens" for all to authenticated using ((auth.uid() = user_id) OR eh_membro_da_loja(user_id)) with check ((auth.uid() = user_id) OR eh_membro_da_loja(user_id));
create policy "biblioteca delete da propria loja" on storage."objects" for delete to authenticated using ((bucket_id = 'biblioteca'::text) AND (((storage.foldername(name))[1] = (auth.uid())::text) OR ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "biblioteca leitura da propria loja" on storage."objects" for select to authenticated using ((bucket_id = 'biblioteca'::text) AND (((storage.foldername(name))[1] = (auth.uid())::text) OR ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "biblioteca membro delete" on storage."objects" for delete to authenticated using ((bucket_id = 'biblioteca'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1]));
create policy "biblioteca membro insert" on storage."objects" for insert to authenticated with check ((bucket_id = 'biblioteca'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1]));
create policy "biblioteca membro select" on storage."objects" for select to authenticated using ((bucket_id = 'biblioteca'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1]));
create policy "biblioteca membro update" on storage."objects" for update to authenticated using ((bucket_id = 'biblioteca'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1])) with check ((bucket_id = 'biblioteca'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1]));
create policy "biblioteca update da propria loja" on storage."objects" for update to authenticated using ((bucket_id = 'biblioteca'::text) AND (((storage.foldername(name))[1] = (auth.uid())::text) OR ((storage.foldername(name))[2] = (auth.uid())::text))) with check ((bucket_id = 'biblioteca'::text) AND (((storage.foldername(name))[1] = (auth.uid())::text) OR ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "biblioteca upload da propria loja" on storage."objects" for insert to authenticated with check ((bucket_id = 'biblioteca'::text) AND (((storage.foldername(name))[1] = (auth.uid())::text) OR ((storage.foldername(name))[2] = (auth.uid())::text)));
create policy "cert dono apaga" on storage."objects" for delete to public using ((bucket_id = 'certificados'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text));
create policy "cert dono atualiza" on storage."objects" for update to public using ((bucket_id = 'certificados'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text));
create policy "cert dono grava" on storage."objects" for insert to public with check ((bucket_id = 'certificados'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text));
create policy "cert dono le" on storage."objects" for select to public using ((bucket_id = 'certificados'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text));
create policy "conversas membro delete" on storage."objects" for delete to authenticated using ((bucket_id = 'conversas'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1]));
create policy "conversas membro insert" on storage."objects" for insert to authenticated with check ((bucket_id = 'conversas'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1]));
create policy "conversas membro select" on storage."objects" for select to authenticated using ((bucket_id = 'conversas'::text) AND eh_membro_da_loja_texto((storage.foldername(name))[1]));

-- Grants exatamente como produção pós-Fase 5 (RLS é a barreira;
-- 0 policies para anon). Tabelas deny-all/sem policy:
-- admin_audit_logs, agente_auditoria, agente_venda_rascunhos,
-- app_erros, loja_segredos, rate_limit_buckets.
grant delete, insert, references, select, trigger, truncate, update on table public."admin_audit_logs" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."admin_audit_logs" to service_role'; end if; end $$;
grant delete, insert, references, select, trigger, truncate, update on table public."agente_auditoria" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."agente_auditoria" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."agente_conversa_estado" to anon;
grant delete, insert, select, update on table public."agente_conversa_estado" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."agente_conversa_estado" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."agente_conversa_estado" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."agente_logs" to anon;
grant delete, insert, select, update on table public."agente_logs" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."agente_logs" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."agente_logs" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."agente_sugestoes" to anon;
grant delete, insert, select, update on table public."agente_sugestoes" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."agente_sugestoes" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."agente_sugestoes" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."agente_tarefas" to anon;
grant delete, insert, select, update on table public."agente_tarefas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."agente_tarefas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."agente_tarefas" to service_role'; end if; end $$;
grant delete, insert, references, select, trigger, truncate, update on table public."agente_venda_rascunhos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."agente_venda_rascunhos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."agentes" to anon;
grant delete, insert, select, update on table public."agentes" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."agentes" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."agentes" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."alertas_estoque" to anon;
grant delete, insert, select, update on table public."alertas_estoque" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."alertas_estoque" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."alertas_estoque" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."aniversario_cupons" to anon;
grant delete, insert, select, update on table public."aniversario_cupons" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."aniversario_cupons" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."aniversario_cupons" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."app_erros" to anon;
grant delete, insert, select, update on table public."app_erros" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."app_erros" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."app_erros" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."assinatura_eventos" to anon;
grant delete, insert, select, update on table public."assinatura_eventos" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."assinatura_eventos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."assinatura_eventos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."assinaturas" to anon;
grant delete, insert, select, update on table public."assinaturas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."assinaturas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."assinaturas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."atendimento_escalacoes" to anon;
grant delete, insert, select, update on table public."atendimento_escalacoes" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."atendimento_escalacoes" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."atendimento_escalacoes" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."biblioteca_fotos" to anon;
grant delete, insert, select, update on table public."biblioteca_fotos" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."biblioteca_fotos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."biblioteca_fotos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."caixas" to anon;
grant delete, insert, select, update on table public."caixas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."caixas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."caixas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."campanha_leads" to anon;
grant delete, insert, select, update on table public."campanha_leads" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."campanha_leads" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."campanha_leads" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."campanhas" to anon;
grant delete, insert, select, update on table public."campanhas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."campanhas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."campanhas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."chat_ia_mensagens" to anon;
grant delete, insert, select, update on table public."chat_ia_mensagens" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."chat_ia_mensagens" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."chat_ia_mensagens" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."cliente_creditos" to anon;
grant delete, insert, select, update on table public."cliente_creditos" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."cliente_creditos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."cliente_creditos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."clientes" to anon;
grant delete, insert, select, update on table public."clientes" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."clientes" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."clientes" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."clube_membros" to anon;
grant delete, insert, select, update on table public."clube_membros" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."clube_membros" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."clube_membros" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."clube_pedidos" to anon;
grant delete, insert, select, update on table public."clube_pedidos" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."clube_pedidos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."clube_pedidos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."conhecimento" to anon;
grant delete, insert, select, update on table public."conhecimento" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."conhecimento" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."conhecimento" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."contato_insights" to anon;
grant delete, insert, select, update on table public."contato_insights" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."contato_insights" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."contato_insights" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."crediario" to anon;
grant delete, insert, select, update on table public."crediario" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."crediario" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."crediario" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."crediario_pagamentos" to anon;
grant delete, insert, select, update on table public."crediario_pagamentos" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."crediario_pagamentos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."crediario_pagamentos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."disparo_template_envios" to anon;
grant delete, insert, select, update on table public."disparo_template_envios" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."disparo_template_envios" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."disparo_template_envios" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."disparo_templates" to anon;
grant delete, insert, select, update on table public."disparo_templates" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."disparo_templates" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."disparo_templates" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."estoque" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."estoque" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."estoque" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."eventos" to anon;
grant delete, insert, select, update on table public."eventos" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."eventos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."eventos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."gerente_mensagens" to anon;
grant delete, insert, select, update on table public."gerente_mensagens" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."gerente_mensagens" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."gerente_mensagens" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."inteligencia_acoes" to anon;
grant delete, insert, select, update on table public."inteligencia_acoes" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."inteligencia_acoes" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."inteligencia_acoes" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."loja_config" to anon;
grant delete, insert, select, update on table public."loja_config" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."loja_config" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."loja_config" to service_role'; end if; end $$;
grant delete, insert, references, select, trigger, truncate, update on table public."loja_segredos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."loja_segredos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."marcas" to anon;
grant delete, insert, select, update on table public."marcas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."marcas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."marcas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."mensagens_agendadas" to anon;
grant delete, insert, select, update on table public."mensagens_agendadas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."mensagens_agendadas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."mensagens_agendadas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."metas" to anon;
grant delete, insert, select, update on table public."metas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."metas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."metas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."notas_fiscais" to anon;
grant delete, insert, select, update on table public."notas_fiscais" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."notas_fiscais" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."notas_fiscais" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."ofertas" to anon;
grant delete, insert, select, update on table public."ofertas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."ofertas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."ofertas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."oportunidades_log" to anon;
grant delete, insert, select, update on table public."oportunidades_log" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."oportunidades_log" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."oportunidades_log" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."organization_members" to anon;
grant delete, insert, select, update on table public."organization_members" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."organization_members" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."organization_members" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."organizations" to anon;
grant delete, insert, select, update on table public."organizations" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."organizations" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."organizations" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."parcelas_crediario" to anon;
grant delete, insert, select, update on table public."parcelas_crediario" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."parcelas_crediario" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."parcelas_crediario" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."permissions" to anon;
grant delete, insert, select, update on table public."permissions" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."permissions" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."permissions" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."push_subscriptions" to anon;
grant delete, insert, select, update on table public."push_subscriptions" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."push_subscriptions" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."push_subscriptions" to service_role'; end if; end $$;
grant delete, insert, references, select, trigger, truncate, update on table public."rate_limit_buckets" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."rate_limit_buckets" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."relatorios_semanais" to anon;
grant delete, insert, select, update on table public."relatorios_semanais" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."relatorios_semanais" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."relatorios_semanais" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."role_permissions" to anon;
grant delete, insert, select, update on table public."role_permissions" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."role_permissions" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."role_permissions" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."roles" to anon;
grant delete, insert, select, update on table public."roles" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."roles" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."roles" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."uso_mensal" to anon;
grant delete, insert, select, update on table public."uso_mensal" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."uso_mensal" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."uso_mensal" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."vendas" to anon;
grant delete, insert, select, update on table public."vendas" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."vendas" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."vendas" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."whatsapp_contatos" to anon;
grant delete, insert, select, update on table public."whatsapp_contatos" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."whatsapp_contatos" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."whatsapp_contatos" to service_role'; end if; end $$;
grant delete, insert, select, update on table public."whatsapp_mensagens" to anon;
grant delete, insert, select, update on table public."whatsapp_mensagens" to authenticated;
grant delete, insert, references, select, trigger, truncate, update on table public."whatsapp_mensagens" to service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public."whatsapp_mensagens" to service_role'; end if; end $$;

-- Buckets de storage (estrutura apenas, nenhum arquivo)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('biblioteca', 'biblioteca', true, 52428800, null) on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('certificados', 'certificados', false, null, null) on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('conversas', 'conversas', false, 52428800, array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/3gpp','audio/ogg','audio/mpeg','audio/mp4','audio/aac','audio/amr','application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/plain']) on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

commit;
