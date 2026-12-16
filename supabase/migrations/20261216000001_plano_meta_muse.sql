-- Plano diário da meta montado pela Muse (portinha do agente),
-- substituindo o redator pago (Anthropic) do /api/gerar-plano.
-- O plano continua em metas.plano (mesmo formato que a tela lê);
-- o que entra é o estado do fluxo:
--   aguardando_muse      dono pediu, Muse monta na próxima passada
--   aguardando_aprovacao  Muse montou, dono confere antes de enviar
--   aprovado              dono aprovou, mensagens liberadas
-- Plano antigo sem status é legado e a tela trata como aprovado.

alter table public.metas
  add column if not exists plano_status text,
  add column if not exists plano_pedido_em timestamptz,
  add column if not exists plano_aprovado_em timestamptz;

alter table public.metas
  drop constraint if exists metas_plano_status_check;

alter table public.metas
  add constraint metas_plano_status_check
  check (plano_status is null or plano_status in ('aguardando_muse', 'aguardando_aprovacao', 'aprovado'));
