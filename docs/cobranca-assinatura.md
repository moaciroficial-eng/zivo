# Cobrança da assinatura — como funciona e o que falta conectar

Setor 1 do fechamento (16/12/2026). Planos: **Essencial R$ 149/mês**,
**Pro R$ 249/mês**, implantação assistida R$ 299 (única, isenta pros pilotos),
trial de 14 dias sem cartão. Rede grande é contrato separado (fora daqui).

## O que estava quebrado (auditoria na main)

1. **Autoativação (P0):** a policy de UPDATE/INSERT em `assinaturas` deixava o
   lojista gravar `status='ativa'`, `plano='pro'` e estender o trial direto
   pela API do Supabase, sem pagar.
2. **Plano gravado antes do pagamento:** clicar "Assinar" já mudava o plano no
   banco (inclusive sem gateway configurado); abandonar o checkout deixava o
   plano trocado.
3. **Upgrade = segunda assinatura:** assinar Pro sendo Essencial criava outro
   preapproval no Mercado Pago sem cancelar o antigo → cobrança dupla.
4. **Webhook surdo e ingênuo:** só aceitava `type=preapproval` (o tipo real é
   `subscription_preapproval`), não validava a assinatura `x-signature`, não
   conferia valor/plano, evento atrasado de assinatura antiga regredia a atual,
   cobrança do mês (`subscription_authorized_payment`) era ignorada e a rota
   respondia 200 sempre — erro interno perdia a atualização sem reenvio.
5. **Sem cancelamento** pelo app, apesar de a tela prometer "cancele quando quiser".
6. **Bloqueio que não bloqueia:** `bloqueado` era calculado e nunca usado;
   sem linha de assinatura o sistema tratava como trial eterno.
7. **Assinar durante o trial cobrava já** (sem `free_trial`), queimando o teste prometido.
8. **Preço duplicado** 97/197 em `lib/assinatura.ts` e na landing, divergindo na primeira mudança.
9. Clique duplo criava checkouts duplicados; `back_url` caía num domínio antigo.

## Como ficou

- **Fonte única de preço** em `lib/assinatura.ts` (149/249), configurável por
  `NEXT_PUBLIC_PLANO_ESSENCIAL_PRECO` / `NEXT_PUBLIC_PLANO_PRO_PRECO` sem caçar
  hardcode. Landing, tela e checkout leem do mesmo lugar.
- **Checkout pendente separado:** `plano_pendente`/`checkout_sub_id`; plano e
  status vigentes só mudam com o Mercado Pago confirmando (webhook ou
  reconciliação ao voltar do checkout / abrir a tela de status).
- **Webhook assinado:** valida `x-signature` (HMAC-SHA256, manifest oficial),
  busca o preapproval na API do MP (nunca confia no corpo), confere valor
  (aceita preço legado 97/197 de quem já pagava), ignora evento de assinatura
  antiga, registra cada evento em `assinatura_eventos` (idempotência/auditoria)
  e responde 5xx em erro interno pro MP reenviar. Sem segredo configurado:
  fail-closed (503), nada entra no escuro.
- **Troca de plano na mesma assinatura** (PUT no preapproval): valor novo nas
  próximas cobranças, sem segunda cobrança.
- **Cancelar pelo app:** cancela no MP primeiro, acesso até o fim do período
  pago, dados guardados, reassinar funciona.
- **Trial honesto:** assinar durante o teste agenda a 1ª cobrança pro fim dele
  (`free_trial`); trial vencido mostra "Teste encerrado".
- **Inadimplência com graça:** pagamento pausado/recusado → `inadimplente` com
  graça de `BILLING_GRACE_DAYS` dias (padrão 3) e aviso na tela; depois disso,
  com `BILLING_ENFORCE=1`, o painel redireciona pra `/assinatura` (que fica
  sempre acessível pra regularizar). Sem enforce, ninguém trava — só o aviso.
- **Fundador isento:** `BILLING_FOUNDER_EMAILS` (lista por vírgula) ou coluna
  `isento` — a Moca.us nunca é bloqueada.
- **Migration `20261216000005`** (colunas novas, fim das policies de
  insert/update do dono, tabela de eventos): **não aplicada** — preview e
  produção compartilham o banco. O código funciona antes dela (grava sem as
  colunas novas e registra o aviso), mas a autoativação só fecha de vez com
  ela aplicada. Aplicar só com aprovação e prova no banco de teste.

## Checklist do Moacir pra cobrar de verdade (nesta ordem)

Nenhum valor de chave vai em chat/código — tudo direto na Vercel/MP.

1. **Conta Mercado Pago de vendedor** (a que vai receber as mensalidades) com
   uma **aplicação** criada em "Suas integrações" no painel de desenvolvedor do MP.
2. **Credenciais de teste primeiro:** na aplicação, pegar o Access Token de
   **teste** e criar contas de teste (vendedor + comprador) no painel do MP.
   A loja de teste no Terny precisa ter o **mesmo e-mail do comprador de teste**
   como login, senão o checkout de teste recusa.
3. **Webhook no painel do MP:** em "Webhooks > Configurar notificações" da
   aplicação, apontar pra `https://<domínio-do-app>/api/assinatura/webhook` e
   ligar os eventos **Planos e assinaturas** (e Pagamentos). Ao salvar, o MP
   gera a **assinatura secreta** (secret signature) — é ela que valida o webhook.
   Pra testar no preview, a URL é a do preview; pra produção, a de produção.
   Atenção: preview e produção compartilham o banco hoje — teste de cobrança
   só com credencial de teste do MP e loja de teste, nunca com dinheiro real.
4. **Variáveis na Vercel** (Settings > Environment Variables), sem mostrar valor pra ninguém:
   - `MP_ACCESS_TOKEN` — token da aplicação (teste no Preview, produção só no Production).
   - `MP_WEBHOOK_SECRET` — assinatura secreta gerada no passo 3.
   - `NEXT_PUBLIC_APP_URL` — URL pública do app (retorno do checkout).
   - `BILLING_FOUNDER_EMAILS` — e-mail(s) isentos (o seu / Moca.us).
   - Opcionais: `BILLING_GRACE_DAYS` (padrão 3), preços por env (acima).
   - `BILLING_ENFORCE=1` **só depois** do teste ponta a ponta passar e das
     lojas piloto avisadas. Ligar antes pode pausar o painel de quem não pagou.
5. **Migration `20261216000005`** aplicada no Supabase (com aprovação, depois
   da prova no banco de teste) — fecha a autoativação e liga o registro de eventos.
6. **Teste ponta a ponta com cartão de teste do MP** (aprovado e recusado, da
   documentação oficial): assinar Essencial e Pro, abandonar checkout, trocar
   de plano, cancelar, pagamento recusado → graça → regularizar. Conferir
   tela `/assinatura`, linha em `assinaturas` e painel do MP a cada passo.
7. Só então trocar pras credenciais de **produção** do MP e ligar o enforce.

Custo: Mercado Pago cobra taxa por transação sobre a mensalidade (conferir a
taxa vigente da conta antes de precificar a margem); não há custo fixo novo
neste setor. Ninguém é cobrado enquanto os passos acima não forem feitos:
sem `MP_ACCESS_TOKEN` + `MP_WEBHOOK_SECRET`, o botão responde "em breve" e
nada é gravado.

## Limites honestos / fila

- Bloqueio é na navegação do painel (proxy). Rotas de API de escrita ainda não
  conferem assinatura uma a uma — antes de ligar `BILLING_ENFORCE=1` em
  produção, aplicar a mesma regra nas APIs (ou aceitar o limite por escrito).
- Sem recibo/nota da mensalidade, sem troca de cartão pelo app (o MP resolve
  no painel do assinante), sem reembolso proporcional automático.
- Franquias por plano (conversas/fotos/templates) são do setor de limites —
  aqui o plano é vendido e cobrado; a medição de uso entra atrás do fechamento.
- Trial começa na primeira visita a `/assinatura` (ou primeiro clique em
  assinar), não no cadastro. Se quiser contar do cadastro, é ajuste pequeno
  no onboarding — decisão do Moacir.
