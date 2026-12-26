# CI — workflow pronto, ativação pendente de permissão

Em 2026-12-26 o arquivo `.github/workflows/ci.yml` **não pôde ser
criado pela integração** (GitHub respondeu `403 Resource not
accessible by integration` só nesse caminho: o app conectado não tem
permissão de *workflows*). Todo o resto do Bloco 0 entrou no PR.

Para ativar (1 passo, Moacir ou coordenador com acesso de escrita):

1. Criar o arquivo `.github/workflows/ci.yml` na branch
   `feat/bloco0-governanca` (ou direto na `main` após o merge) com o
   conteúdo abaixo, sem mudar nada; ou conceder permissão de
   workflows ao app do GitHub e pedir pra Muse reenviar.
2. Abrir/atualizar um PR e conferir os dois jobs verdes:
   **app** (lint + typecheck + testes + build, valores fictícios,
   nenhum segredo) e **banco** (Postgres 17 descartável: stub +
   baseline + drift + isolamento de 2 lojas).

```yaml
# CI mínimo do Terny (Bloco 0 — governança).
# Sem nenhum segredo: build usa valores fictícios, banco é descartável.
name: CI

on:
  pull_request:
  push:
    branches: [main]

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

jobs:
  app:
    name: lint + typecheck + testes + build
    runs-on: ubuntu-latest
    env:
      # Valores fictícios só pro build compilar; nada aqui acessa
      # produção, WhatsApp, cobrança ou IA.
      NEXT_PUBLIC_SUPABASE_URL: https://ci-exemplo.supabase.co
      NEXT_PUBLIC_SUPABASE_ANON_KEY: ci-anon-ficticia
      SUPABASE_SERVICE_ROLE_KEY: ci-service-role-ficticia
      NEXT_PUBLIC_APP_URL: http://localhost:3000
      NEXT_PUBLIC_SITE_URL: http://localhost:3000
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - name: Lint
        run: npm run lint
      - name: Typecheck
        run: npx tsc --noEmit
      - name: Testes existentes
        run: npm test
      - name: Teste de governança de schema
        run: node --test tests/governanca-schema.test.mts
      - name: Build
        run: npm run build

  banco:
    name: baseline + isolamento RLS (Postgres descartável)
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:17
        env:
          POSTGRES_PASSWORD: ci-descartavel
          POSTGRES_DB: terny_teste
        ports: ["5432:5432"]
        options: >-
          --health-cmd "pg_isready -U postgres"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
    env:
      PGPASSWORD: ci-descartavel
    steps:
      - uses: actions/checkout@v4
      - name: Instalar cliente psql
        run: sudo apt-get update -qq && sudo apt-get install -y -qq postgresql-client
      - name: Stub Supabase + baseline + drift + isolamento 2 lojas
        run: |
          PSQL="psql -h localhost -U postgres -d terny_teste -v ON_ERROR_STOP=1 -q"
          $PSQL -f tests/db/stub-supabase.sql
          $PSQL -f supabase/baseline/schema.sql
          $PSQL -f supabase/migrations/20261226000002_bloco0_governanca_drift.sql
          $PSQL -f tests/db/isolamento.sql
```
