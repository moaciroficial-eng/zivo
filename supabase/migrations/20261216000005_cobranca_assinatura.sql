-- Cobrança da assinatura de verdade (setor 1 do fechamento).
-- NÃO aplicar em produção sem aprovação do Moacir e prova no banco de teste:
-- preview e produção compartilham o banco. O código funciona antes dela
-- (grava sem as colunas novas e registra), mas autoativação só fecha de
-- vez com esta migration aplicada.

-- 1) Estado honesto do checkout/cancelamento --------------------------------
alter table public.assinaturas
  add column if not exists plano_pendente  text,        -- plano do checkout aguardando pagamento
  add column if not exists checkout_sub_id text,        -- preapproval pendente no gateway
  add column if not exists acesso_ate      timestamptz, -- fim do período pago / fim da graça
  add column if not exists cancelada_em    timestamptz,
  add column if not exists isento          boolean not null default false; -- fundador/Moca.us

alter table public.assinaturas
  drop constraint if exists assinaturas_status_check,
  drop constraint if exists assinaturas_plano_check,
  drop constraint if exists assinaturas_plano_pendente_check;
alter table public.assinaturas
  add constraint assinaturas_status_check
    check (status in ('trial', 'ativa', 'inadimplente', 'cancelada')),
  add constraint assinaturas_plano_check
    check (plano is null or plano in ('essencial', 'pro')),
  add constraint assinaturas_plano_pendente_check
    check (plano_pendente is null or plano_pendente in ('essencial', 'pro'));

-- 2) Fim da autoativação (P0-1) ---------------------------------------------
-- Antes: policy de UPDATE/INSERT deixava o dono gravar status='ativa',
-- plano='pro' e estender o trial direto pela API do Supabase, sem pagar.
-- Agora o lojista só LÊ a própria linha; quem grava é o servidor
-- (service_role ignora RLS): webhook confirmado, criar/cancelar.
drop policy if exists "assinatura own insert" on public.assinaturas;
drop policy if exists "assinatura own update" on public.assinaturas;
-- "assinatura own select" permanece (leitura da própria linha).
alter table public.assinaturas enable row level security;

-- 3) Eventos do gateway: idempotência + auditoria ----------------------------
create table if not exists public.assinatura_eventos (
  id          bigint generated always as identity primary key,
  gateway     text not null default 'mercadopago',
  evento_id   text not null,               -- id da notificação do MP
  tipo        text not null,               -- subscription_preapproval | subscription_authorized_payment
  user_id     uuid references auth.users(id) on delete set null,
  resultado   text not null,               -- motivo da decisão (pagamento_autorizado, valor_divergente, ...)
  criado_em   timestamptz not null default now(),
  unique (gateway, evento_id)
);
alter table public.assinatura_eventos enable row level security;
-- Sem policy de propósito: só service_role (servidor) lê/grava.
