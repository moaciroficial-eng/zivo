# Fase 4 — Estrutural multi-tenant

WhatsApp é só a API oficial da Meta (Cloud API). Z-API/Evolution são
legado removido do código; credenciais legadas são destruídas pela
migration 03.

## Arquitetura

- `user_id` físico continua sendo a chave do tenant nas tabelas
  (significa "dono da loja"). Não renomear: são centenas de filtros.
- `organizations` (1 por loja, `owner_user_id` = tenant) +
  `organization_members` (papéis `owner`/`admin`/`manager`/`member`,
  convite por link com hash de token, validade 7 dias) +
  `roles`/`permissions`/`role_permissions` espelhando a matriz de
  `lib/tenant-core.ts`.
- `lib/tenant.ts#getTenantContext()` é o helper único: membro resolve
  para a loja dona; cookie `terny_org` escolhe a organização ativa
  (validado contra membership). Sem membership = contexto legado
  (dono da própria loja), então o login atual não muda antes nem
  depois das migrations.
- Funcionário `member` cai no modo funcionária automaticamente; o PIN
  fica só para balcão compartilhado no login do dono (transição).
- RLS por membership (`eh_membro_da_loja`/`papel_na_loja`), mantendo
  compatibilidade 1 login = 1 loja. A garantia do RLS é isolamento
  entre lojas; permissão fina (valores, preço, config) mora na
  API/UI. Apagar venda/caixa/crediário e ler metas/relatórios exige
  manager+; escrever `loja_config` exige owner/admin.
- Segredos (`meta_access_token`, `fiscal_csc`, `fiscal_cert_senha`,
  `mp_access_token`, `modo_pin_hash`) vivem em `loja_segredos`, só
  `service_role`, sem policy. Telas recebem só máscara/existência;
  escrita por `POST /api/configuracoes/segredos`.
- Mídia de conversa recebida vai pro bucket privado `conversas`
  (`<tenantId>/<arquivo>`); a mensagem guarda
  `/api/whatsapp/midia/<tenantId>/<arquivo>`, que confere o tenant e
  redireciona pra signed URL de 300s. Foto de produto continua no
  bucket público `biblioteca` (vitrine/template/Meta precisam de
  link público). Mídia antiga pública continua exibindo.
- Billing: Essencial R$97 (2 membros, 500 produtos, 1.000 clientes,
  300 IA/mês), Pro R$197 (10 / 5.000 / 10.000 / 3.000), trial 14 dias
  com limites do Pro. Carência: trial vencido 3 dias, inadimplente
  7 dias; cancelada usa até o fim do período pago; suspensa bloqueia.
  Enforcement só para loja com organização não isenta (ou
  `BILLING_ENFORCE=1`); fundadora/Moca é isenta e nunca bloqueia.
  Dunning diário em `/api/cron/billing-dunning` (13:00 UTC).
- Rate limit distribuído no Postgres (`rate_limit_buckets` + RPC
  atômica), sem serviço pago; cota de IA mensal em `uso_mensal`
  (painel: chat/gerente/consultora; atendimento automático ao cliente
  não é barrado pela cota nesta entrega).
- Admin global em `/admin/lojas` (gate de fundador, auditado em
  `admin_audit_logs`): lojas, assinaturas, bloquear/desbloquear,
  métricas, logs.

## Ordem de aplicação (coordenador, após merge)

O código funciona antes e depois das migrations (fallback legado
quando tabela/coluna não existe), então a ordem segura é:

1. Merge + deploy.
2. Backup do banco.
3. Conferir: `select count(*) from loja_config;` e que a loja
   fundadora é a mais antiga (o backfill marca a mais antiga como
   isenta). Conferir duplicidade de `meta_phone_number_id`.
4. Aplicar `supabase/migrations/20261226000002_fase4_organizations_billing.sql`.
5. Aplicar `supabase/migrations/20261226000003_fase4_rls_segredos_storage.sql`.
6. Validações manuais descritas no fim de cada migration + teste
   negativo com 2 lojas (funcionário de uma não vê a outra).
7. Confirmar no deploy que o plano da Vercel aceita o 5º cron
   (`billing-dunning`).

Rollback: descrito no cabeçalho de cada migration. Nenhum dado de
venda/cliente/conversa é alterado; rollback não perde operação.

## Limpeza de envs legadas (documentada, não executada)

Na Vercel, remover quando o coordenador/Moacir autorizar:
`ZAPI_*` e `EVOLUTION_*` (nenhum código lê mais). Não remover por
conta própria a partir desta frente.

## Rotação do token Meta (aguardando janela combinada — não executar sem combinar)

1. Combinar janela curta com a loja (atendimento pode pausar minutos).
2. No Meta Business, gerar novo token permanente do System User com
   as mesmas permissões do atual.
3. Salvar o novo token em Configurações → Loja (ou refazer o
   embedded signup) — ele vai para `loja_segredos`, nunca pro
   navegador.
4. Testar conexão na tela e enviar mensagem/template de teste para
   o próprio número; confirmar recebimento e resposta do agente.
5. Confirmar webhook recebendo (mandar mensagem de outro número).
6. Só então revogar o token antigo na Meta.
7. Monitorar erros do WhatsApp por algumas horas.

## Residuais conhecidos

- Uploads outbound do dono no inbox ainda usam `biblioteca` pública
  em alguns fluxos (a Meta busca o link).
- `member` via PostgREST direto lê valores/custo da própria loja
  (UI esconde; isolamento entre lojas é a garantia do RLS).
- Badges de não lidas somam todas as organizações do usuário.
- Push é pessoal por usuário; funcionário pode não receber push da
  loja.
- Convite não envia e-mail: o dono manda o link manualmente.
- Admin global depende do e-mail fundador (sem tabela de platform
  admins nesta entrega).
