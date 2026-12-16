-- Entrada guiada do lojista (onboarding) — progresso retomável.
--
-- Uma linha por dono de loja: em que passo ele parou, o plano que
-- escolheu no teste grátis, o que já concluiu e o que pulou (pulado
-- continua pendência honesta no checklist, nunca vira "pronto").
-- `dados` é rascunho leve da tela (ex.: cidade separada do endereço);
-- NUNCA guardar chave Pix, token ou qualquer segredo aqui — Pix mora
-- em loja_config e credencial de WhatsApp também.
--
-- Loja antiga sem linha aqui (ex.: Moca.us) não é afetada: o login só
-- manda pro onboarding quem tem linha começada e não concluída.
--
-- NÃO aplicar sem aprovação do Moacir. Enquanto não entra, a tela
-- salva o progresso no aparelho do lojista e avisa isso na tela.

create table if not exists public.onboarding_progresso (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  passo_atual       text not null default 'plano'
                      check (passo_atual in ('plano','loja','produtos','whatsapp','pix','pronto')),
  plano_escolhido   text check (plano_escolhido is null or plano_escolhido in ('essencial','pro')),
  passos_concluidos jsonb not null default '[]'::jsonb,
  passos_pulados    jsonb not null default '[]'::jsonb,
  dados             jsonb not null default '{}'::jsonb,
  concluido_em      timestamptz,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now()
);

alter table public.onboarding_progresso enable row level security;

drop policy if exists "onboarding own select" on public.onboarding_progresso;
drop policy if exists "onboarding own insert" on public.onboarding_progresso;
drop policy if exists "onboarding own update" on public.onboarding_progresso;

create policy "onboarding own select" on public.onboarding_progresso
  for select using (auth.uid() = user_id);
create policy "onboarding own insert" on public.onboarding_progresso
  for insert with check (auth.uid() = user_id);
create policy "onboarding own update" on public.onboarding_progresso
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

comment on table public.onboarding_progresso is
  'Progresso da entrada guiada do lojista (plano, loja, produtos, WhatsApp, Pix). Sem segredo aqui.';
