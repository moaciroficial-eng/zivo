-- Foto de produto melhorada pela Muse dentro do Terny.
-- Aditiva e idempotente: só colunas novas em biblioteca_fotos.
-- Fotos antigas nascem 'pronta' (já estão no padrão do catálogo) e
-- NÃO entram na fila; foto nova sobe como 'pendente' pela tela, com
-- a original guardada em url_original/storage_path_original.
-- A portinha (/api/agente/fotos/*) só enxerga a loja do agente e
-- nunca apaga a original.

alter table public.biblioteca_fotos
  add column if not exists status_foto text not null default 'pronta'
    check (status_foto in ('pendente', 'pronta', 'erro')),
  add column if not exists url_original text,
  add column if not exists storage_path_original text,
  add column if not exists melhorada_em timestamptz;

create index if not exists biblioteca_fotos_pendentes_idx
  on public.biblioteca_fotos (user_id, status_foto)
  where status_foto = 'pendente';
