# Operação do Terny — índice de runbooks

Atualizado em 2026-12-26 (frente limpezas/docs). Produção:
`clubemoca.com.br`, projeto Vercel `zivo`, Supabase `zivo-projection`
(ref `hpaiihfbrvldfxjueeaw`, sa-east-1). Atendimento é **só Meta oficial**
(Cloud API); Z-API/Evolution são legado removido do código.

| Runbook | Quando usar |
|---|---|
| `backup-recovery.md` | backup, restore, antes de qualquer DDL |
| `deploy.md` | publicar código, migration, rollback, crons |
| `incidentes-whatsapp-meta.md` | WhatsApp parou, webhook, **rotação da credencial Meta** |
| `onboarding-lojista.md` | entrar loja nova (trial → WhatsApp → assinatura) |
| `religacao-ia.md` | religar a IA interna com teto e medição |
| `banco-teste-e-preview.md` | criar `terny-teste` (grátis) e separar o preview |
| `ci-pendente.md` | ativar o CI (workflow pronto) |

Regras que valem pra todos: nenhum segredo em chat/commit/log/relatório
(só nomes de env); produção e gasto só com o sim consciente do Moacir;
preview hoje escreve no banco de produção (faixa vermelha) até o
`terny-teste` existir.
