-- Até 3 fotos por produto no fluxo da foto melhorada (PR #9).
-- A foto principal continua sendo a única foto de catálogo em
-- biblioteca_fotos; as até 2 fotos extras (detalhes e ângulo do
-- tecido) ficam ligadas à MESMA linha, em fotos_referencia, só como
-- referência pra Muse montar a imagem final mais real. Elas não
-- viram fotos de catálogo separadas nem entram sozinhas na fila de
-- melhoria (a fila continua sendo status_foto = 'pendente').
--
-- Formato: [{ "url": "...", "storage_path": "...",
--             "papel": "detalhes" | "tecido" }]  (máx. 2 itens)
--
-- Aditiva e idempotente. Sem esta migration no banco (preview
-- compartilha o banco de produção), o código salva a foto principal
-- do jeito antigo e avisa que as referências não foram guardadas;
-- a portinha lista as pendentes com fotos_referencia = [].

alter table public.biblioteca_fotos
  add column if not exists fotos_referencia jsonb not null default '[]'::jsonb
    check (
      jsonb_typeof(fotos_referencia) = 'array'
      and jsonb_array_length(fotos_referencia) <= 2
    );
