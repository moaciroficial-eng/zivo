-- Isolamento entre lojas: bucket 'biblioteca' (fotos de produto/campanha).
--
-- Antes: qualquer usuário logado podia inserir, ALTERAR e APAGAR objeto
-- de qualquer loja (policy só conferia o bucket), e a leitura via API
-- era pública (dava pra listar as fotos de todas as lojas).
--
-- Agora: escrita/edição/remoção e listagem só na pasta da própria loja.
-- Os caminhos em uso guardam o user_id no 1º ou no 2º segmento:
--   <user_id>/...            (biblioteca)
--   whatsapp/<user_id>/...   (mídia do WhatsApp)
--   logos/<user_id>/...      (logo do clube)
--   campanhas/<user_id>/...  (foto de campanha; caminho novo neste PR)
-- A URL pública da foto continua abrindo (bucket público serve o objeto
-- pela URL sem passar pela policy de select) — WhatsApp/clube não quebram.
-- O service-role (servidor) ignora RLS e segue igual.
--
-- Aplicada em produção em 2026-12-16 com autorização do dono (segurança
-- delegada à Muse). Prova com duas lojas semeadas segue pendente do banco
-- de teste separado; URL pública conferida após aplicar.

drop policy if exists "biblioteca leitura publica" on storage.objects;
create policy "biblioteca leitura da propria loja" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'biblioteca'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (storage.foldername(name))[2] = auth.uid()::text
    )
  );

drop policy if exists "biblioteca upload logado" on storage.objects;
create policy "biblioteca upload da propria loja" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'biblioteca'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (storage.foldername(name))[2] = auth.uid()::text
    )
  );

drop policy if exists "biblioteca update logado" on storage.objects;
create policy "biblioteca update da propria loja" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'biblioteca'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (storage.foldername(name))[2] = auth.uid()::text
    )
  )
  with check (
    bucket_id = 'biblioteca'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (storage.foldername(name))[2] = auth.uid()::text
    )
  );

drop policy if exists "biblioteca delete logado" on storage.objects;
create policy "biblioteca delete da propria loja" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'biblioteca'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (storage.foldername(name))[2] = auth.uid()::text
    )
  );
