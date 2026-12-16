# Isolamento entre lojas — auditoria (item 2 da fila de abertura)

Tenant = `user_id` (dono da loja). RLS nas tabelas está no padrão
`user_id = auth.uid()`; o risco real está nas rotas de servidor que usam
service-role (furam o RLS) e nas policies de storage.

## Achados e correções neste PR

1. **Rota interna fail-open (crítico).** Agentes internos, gerente,
   owner/comando e os 6 crons só exigiam segredo *se* a env existisse
   (`if (secret && ...)`). Sem `WEBHOOK_SECRET`/`CRON_SECRET` na Vercel,
   qualquer pessoa chamava a rota passando o `userId` de outra loja e
   lia conversa/estoque ou disparava mensagem. Agora fail-closed via
   `autorizadoPorSegredo` (sem segredo no servidor = 401 pra todo mundo).
2. **Webhooks fail-open.** Z-API (`?loja=<user_id>` sem token se
   `ZAPI_WEBHOOK_TOKEN` ausente) e Meta (assinatura ignorada sem
   `META_APP_SECRET`) aceitavam mensagem forjada em qualquer loja.
   Agora recusam sem segredo.
3. **Legado sem login.** `GET /api/whatsapp/debug` apagava/recriava a
   instância Evolution sem autenticação; `/api/whatsapp/foto` alterava
   contato de qualquer loja sem login. Debug agora exige o segredo
   interno; foto exige login e filtra pela loja.
4. **IDOR entre lojistas logados.** Rotas que recebiam id no corpo e
   buscavam sem `user_id`: enviar-sugestao (lia telefone e mandava
   WhatsApp pro cliente de outra loja; alterava log alheio),
   calcular-insight (nome/tamanhos de cliente alheio), pos-venda
   (telefone de cliente alheio + agradecimento), produtos-foto
   (tamanhos/fotos enviadas de contato alheio), marcar-lida.
   Todas filtram pela loja do usuário agora.
5. **Storage `biblioteca`.** Qualquer lojista logado podia alterar/apagar
   foto de outra loja e listar todas via API. Migration nova limita
   escrita/listagem à pasta da própria loja (URL pública segue abrindo);
   upload de campanha passa a gravar em `campanhas/<user_id>/...`.

## Conferido e ok (sem mudança)

- Clube público (comprar/entrar/webhook MP): resolve a loja pelo slug e
  filtra estoque/membros/pedidos por ela.
- Portinha do agente: chave própria, loja fixa por env, toda query com
  `user_id`. Antes de abrir pra outras lojas precisa chave **por loja**
  (item 4, entrada guiada) — hoje ela é da Moca.us por desenho.
- Ofertas salvas, crediário, plano da meta, áudio: queries com `user_id`.
- Tabelas do agente: RLS ligado sem policy (só service-role acessa).
- Bucket `certificados`: privado, pasta do dono.

## Antes de mergear (conferido em 2026-12-16)

Fail-closed só é seguro se os segredos existirem na Vercel (produção E
preview). Conferir que estão configurados — sem mostrar o valor:
`WEBHOOK_SECRET`, `CRON_SECRET`, `META_APP_SECRET` e, se a Z-API ainda
for usada em alguma loja, `ZAPI_WEBHOOK_TOKEN` (+ token na URL do
webhook dela). Se algum não existir, criar antes do merge, senão o
pipeline interno/cron/webhook para de responder (401) — de propósito.

## Pendente de prova (banco de teste separado, item 1)

Migration de storage aplicada em produção em 2026-12-16 com autorização
do dono. Com o projeto `terny-teste` criado
(custo confirmado pelo Moacir), provar com duas lojas semeadas:
login A não lê/edita/apaga cliente, estoque, venda, conversa, oferta e
foto da loja B (RLS + rotas IDOR acima + storage); cron processa cada
loja só com os dados dela; webhook de uma loja não cai na outra.
A prova com duas lojas segue como validação posterior.
