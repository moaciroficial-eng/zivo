# Incidentes WhatsApp/Meta + rotação da credencial — runbook

Canal único: **Cloud API oficial da Meta**. Z-API/Evolution não são
fallback (código removido; envs legadas aguardando remoção no painel).
Credencial da loja vive em `loja_segredos` (só service_role); tela mostra
só máscara. Webhook: `/api/whatsapp/meta` (HMAC `META_APP_SECRET`,
verify token `META_VERIFY_TOKEN`).

## Diagnóstico rápido (nessa ordem)

1. **Site vivo?** `/login` 200. Se não, é deploy/Vercel (`deploy.md`).
2. **Webhook recebendo?** Mandar mensagem de outro número pro número da
   loja; ver se entra na conversa no painel. Não entra → conferir na
   Meta (app → WhatsApp → Configuration): URL do webhook, verify token,
   campos assinados (`messages`). `GET` de verificação tem que responder
   o challenge.
3. **Envio falhando?** Configurações → Loja → testar conexão Meta.
   Erros comuns: token expirado/revogado (401/190), número não registrado
   na Cloud API, template pausado/rejeitado, janela de 24h fechada
   (fora dela só template aprovado), mídia recusada (131053: formato/
   tamanho — áudio do dono já converte via WAV).
4. **Agente não responde mas mensagem entra?** Conferir
   `/api/agente/whatsapp/pendentes` (401 sem segredo = fail-closed ok),
   erros em `/admin/erros`, e se a loja está `processamento_ativo`
   (assinatura suspensa pausa automação; Moca é isenta).
5. **Template não entrega?** Status na Meta (aprovado?), categoria
   (marketing custa e tem limite de qualidade), número do cliente com
   WhatsApp e opt-in. Nunca disparar pra cliente sem testar antes no
   número do próprio Moacir.

Escalação: se for a Meta (status do WhatsApp Business Platform fora do
ar), não há o que fazer além de avisar a loja e esperar; atendimento
manual pelo painel continua se o envio funcionar.

## Rotação da credencial Meta (incidente C-04) — aguardando janela

Motivo: o token já esteve gravado em `whatsapp_mensagens.raw` até
2026-12-10 (código corrigido, histórico expurgado na Fase 3). Até
rotacionar, o incidente não está encerrado. **Não executar sem combinar
janela com o Moacir** (atendimento pode pausar minutos). Passo a passo:

1. Combinar janela curta fora do pico; avisar que pode pausar minutos.
2. Meta Business → System User do app → gerar **novo token permanente**
   com as mesmas permissões do atual (`whatsapp_business_messaging`,
   `whatsapp_business_management`). Não colar o valor em chat/log.
3. Salvar o novo token em Configurações → Loja (vai pra `loja_segredos`,
   nunca pro navegador) — ou refazer o embedded signup.
4. Testar conexão na tela; enviar mensagem/template de teste pro número
   do próprio Moacir; confirmar recebimento e resposta do agente.
5. Confirmar webhook recebendo (mensagem de outro número entra no painel).
6. **Só então** revogar o token antigo na Meta.
7. Monitorar erros do WhatsApp por algumas horas (`/admin/erros` +
   conversa de teste). Se algo falhar antes do passo 6, voltar o token
   antigo na tela (ele ainda vale) e investigar sem pressa.
8. Registrar data/hora da rotação no relatório da frente (sem valores).
