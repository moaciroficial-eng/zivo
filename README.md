# Terny

Sistema de gestão e vendas para lojas de roupas: estoque, clientes, vendas,
campanhas e atendimento no WhatsApp, com inteligência para achar o produto
certo para o cliente certo.

Identidade visual: **Fio de Ouro** — dourado (`#C79A54`) sobre ônix
(`#0B0B0D`), wordmark *tern* + *y* dourado em Fraunces e Geist no sistema.

> O repositório ainda carrega o nome original do projeto (`zivo`); o produto
> se chama **Terny**.

## Rodando localmente

```bash
npm install
npm run dev
```

Abra [http://localhost:3000](http://localhost:3000).

É preciso configurar as variáveis de ambiente (Supabase, Meta/WhatsApp etc.)
num arquivo `.env.local` — peça os valores a quem administra o projeto.
Nunca commite segredos.

## Comandos

```bash
npm run build   # build de produção
npm run lint    # ESLint
npm test        # testes (node --test)
```

## Stack

- [Next.js](https://nextjs.org) (App Router) + React + TypeScript
- Tailwind CSS
- Supabase (banco e autenticação)
- WhatsApp pela Cloud API oficial da Meta
- Deploy na Vercel
