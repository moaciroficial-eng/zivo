# Onboarding de lojista novo — runbook

Estado em 2026-12-26: estrutura pronta (organizations/members/roles,
trial, billing com enforcement, admin global), **nunca exercitada com
segundo tenant real**. Preços hoje no código: Essencial R$ 97 / Pro
R$ 197 — a auditoria de custo de IA recomenda rever (R$ 249/449) antes
de vender; decisão do Moacir. Trial 14 dias com limites do Pro;
carência trial 3 dias, inadimplente 7 dias; Moca isenta, nunca bloqueia.

## Antes do primeiro lojista (obrigatório)

Backup decidido (Supabase Pro ou rotina manual — `backup-recovery.md`),
`terny-teste` criado e preview separado, rotação Meta feita, CI ativo,
5º cron confirmado, envs legadas removidas, teste de fumaça abaixo
verde no banco de teste.

## Passo a passo da loja nova

1. **Cadastro**: lojista cria conta (senha mínima 8) → sistema provisiona
   organização + owner + assinatura trial automaticamente.
2. **Onboarding no app**: dados da loja (nome, slug do clube, Pix,
   horários) → passo de WhatsApp/equipe.
3. **WhatsApp da loja**: embedded signup (popup Meta, WABA da loja —
   quem paga a Meta é a loja) ou conexão manual (Phone Number ID + WABA
   + token em Configurações → Loja). Provisionar templates aprovados pra
   WABA nova (botão na tela). Testar: mensagem pro número da loja,
   resposta do agente, template de teste **no número do dono primeiro**.
   Pré-requisitos Meta (verificação de negócio, app review) podem levar
   dias — começar cedo; detalhe em `docs/whatsapp-embedded-signup.md`.
4. **Estoque/clientes**: importar (NF-e XML é grátis; etiqueta/foto tem
   custo de IA — ver `religacao-ia.md`; teto no trial antes de pagar).
   Conferir foto de produto no padrão e grade por tamanho.
5. **Equipe**: Configurações → Equipe → convite por link (7 dias, dono
   manda o link; não sai e-mail). Papéis: member atende/vende sem
   valores; manager + valores/estoque/campanhas; admin/owner tudo.
6. **Assinatura**: lojista assina no Mercado Pago (Pix 0,99% / cartão
   ~4%); webhook grava status; dunning diário cobra/suspende nas
   carências. Conferir em `/admin/lojas` (gate do fundador, auditado).
7. **Go-live**: venda de teste ponta a ponta (conversa → opção com foto
   → Pix → dono confirma recebimento → baixa de estoque), clube VIP no
   ar, e combinar canal de suporte + janela de acompanhamento da 1ª
   semana.

## Teste de fumaça (no `terny-teste`, antes de vender)

Signup loja fictícia → trial → onboarding → WhatsApp (número de teste
Meta) → venda → assinatura de teste → bloqueio/desbloqueio → convite de
funcionário → funcionário não vê outra loja nem valores. Registrar
resultado e custo de IA medido por função.
