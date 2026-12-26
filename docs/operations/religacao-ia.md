# Religação da IA interna — runbook (sem gastar até o sim)

Base: `auditoria-custo-ia.md` (2026-12-26). Hoje: chave global
`ANTHROPIC_API_KEY` na Vercel, **sem crédito** (IA interna desligada;
atendimento da Moca roda pela Muse externa). Câmbio de referência
US$ 1 ≈ R$ 5,65.

## Valores exatos sugeridos

| Item | Valor |
|---|---|
| Crédito inicial Anthropic | **US$ 20** (≈ R$ 113) — cobre ~1 mês de medição na Moca com folga |
| Teto mensal da conta (spend limit) | **US$ 30/mês** no começo |
| Alerta de gasto | **US$ 10** e **US$ 20** (e-mail) |
| Auto-recharge | **desligado** até a medição fechar |
| Custo esperado/loja com controle | Essencial **R$ 7–15/mês**; Pro **R$ 40–60/mês** (com provador cotado) |
| Sem controle (código de hoje) | ~R$ 100/mês numa loja só — **não religar assim** |

## Ordem dos passos (não inverter)

1. **Código antes do crédito**: trocar IDs de modelo
   (`claude-haiku-4-5` → Haiku 5.5, ~10× mais barato;
   `claude-sonnet-4-6` → Sonnet 5.6), corrigir cache (prefixo fixo
   separado do histórico), tetos de contexto/histórico/conhecimento,
   chat/gerente por candidatos+tools (não a loja inteira).
2. **Medição antes de abrir**: gravar `usage` (tokens entrada/saída/
   cache) por loja/função/modelo em toda chamada; cota ponderada em
   custo (hoje `uso_mensal` conta 1/req em 3 rotas). Atendimento
   registra e tem teto anti-abuso alto, degradando pra template/
   escalação — nunca parar de responder cliente no meio do mês.
3. **Crédito com teto**: Moacir põe US$ 20 na Anthropic, spend limit
   US$ 30/mês, alertas US$ 10/20, auto-recharge desligado. Chave segue
   env global da Vercel (nunca por loja, nunca no navegador).
4. **Medir na Moca por 2–4 semanas**: custo real por função
   (atendimento/msg, painel/req, motor/dia, etiqueta/peça) e qualidade
   dos modelos novos nas funções críticas (atendimento, etiqueta).
5. **Só então fixar cota de plano**: sugestão da auditoria — Essencial
   ~3.000 msgs atendimento/mês, painel leve 100 req, sem provador (ou
   10 amostra); Pro ~8.000 msgs, painel Sonnet 300 req, provador
   100/mês inclusos, excedente R$ 0,99/geração. Onboarding: taxa de
   implantação R$ 299–499 (custo IA controlado R$ 5–20/loja), teto de
   cadastro no trial.
6. Provador/transcrição/foto: provedor por teste de fidelidade
   (logo/estampa), chave no servidor, cota por loja/cliente, registro
   por geração. Transcrição Groq ~R$ 0,004/min dentro do Terny.

## Como medir (o que olhar toda semana)

Painel Anthropic (gasto/dia) × `usage` gravado por função: divergência
>10% = chamada sem registro. Custo por loja = soma `usage` do mês;
alertar loja que passar de 2× a mediana. Se o mês fechar acima do
teto, a IA degrada (template/escalação), a venda não para.
