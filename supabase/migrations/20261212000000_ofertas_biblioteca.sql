-- Biblioteca de ofertas salvas no WhatsApp.
-- A tabela `ofertas` já guarda toda oferta enviada (peças, tamanhos, preço
-- de/por, cliente, data). Faltavam só duas coisas pra biblioteca:
--   nome      -- nome editável (vazio = nome automático cliente·tamanho·data)
--   arquivada -- tirar da lista principal sem excluir
-- Idempotente e aditiva: não altera nem apaga dado existente. O código da
-- biblioteca funciona antes dela (nome automático, sem arquivar) e passa a
-- gravar nome/arquivada depois de aplicada no SQL Editor do Supabase.

alter table ofertas add column if not exists nome text;
alter table ofertas add column if not exists arquivada boolean not null default false;

create index if not exists ofertas_biblioteca_idx
  on ofertas(user_id, arquivada, created_at desc);
