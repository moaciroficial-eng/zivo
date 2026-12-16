#!/usr/bin/env node
// Aplica supabase/migrations/*.sql (ordem de nome) no projeto Supabase de
// TESTE via Management API, registrando ok/erro de cada arquivo.
//
// Uso:
//   SUPABASE_ACCESS_TOKEN=... TESTE_SUPABASE_REF=<ref-do-teste> \
//     node scripts/aplicar-migrations-teste.mjs [--continuar-apos-erro]
//
// Segurança:
// - Recusa o ref de produção conhecido e qualquer ref não informado.
// - O token vem só do ambiente; nunca é impresso.
// - Para no primeiro erro por padrão (migration que não roda do zero é
//   achado: corrigir com migration NOVA em branch, nunca editar a antiga).
// - Grava migrations-teste-resultado.json na raiz (sem segredo nenhum).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REF_PRODUCAO = "hpaiihfbrvldfxjueeaw"; // zivo-projection (público)
const ref = process.env.TESTE_SUPABASE_REF;
const token = process.env.SUPABASE_ACCESS_TOKEN;
const continuar = process.argv.includes("--continuar-apos-erro");

if (!ref || !token) {
  console.error("ERRO: defina TESTE_SUPABASE_REF e SUPABASE_ACCESS_TOKEN.");
  process.exit(2);
}
if (ref === REF_PRODUCAO) {
  console.error("ERRO: esse ref é o de PRODUÇÃO. Abortando sem aplicar nada.");
  process.exit(2);
}

const dir = join(process.cwd(), "supabase", "migrations");
const arquivos = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
console.log(`Projeto de teste: ${ref} · ${arquivos.length} migrations`);

const resultado = [];
for (const arquivo of arquivos) {
  const sql = readFileSync(join(dir, arquivo), "utf8");
  const inicio = Date.now();
  let ok = false, detalhe = "";
  try {
    const resp = await fetch(
      `https://api.supabase.com/v1/projects/${ref}/database/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: sql }),
      },
    );
    const texto = await resp.text();
    ok = resp.ok;
    detalhe = ok ? "" : `HTTP ${resp.status}: ${texto.slice(0, 500)}`;
  } catch (e) {
    detalhe = String(e).slice(0, 500);
  }
  resultado.push({ arquivo, ok, ms: Date.now() - inicio, detalhe });
  console.log(`${ok ? "OK  " : "ERRO"} ${arquivo}${detalhe ? " — " + detalhe : ""}`);
  writeFileSync(
    "migrations-teste-resultado.json",
    JSON.stringify({ ref, quando: new Date().toISOString(), resultado }, null, 2),
  );
  if (!ok && !continuar) {
    console.error(
      "\nParou no primeiro erro. Registre o achado e corrija com migration " +
      "nova em branch (nunca editar a antiga). Para mapear todos os erros " +
      "de uma vez num banco descartável: --continuar-apos-erro",
    );
    process.exit(1);
  }
}
const falhas = resultado.filter((r) => !r.ok).length;
console.log(`\nFim: ${resultado.length - falhas}/${resultado.length} migrations OK.`);
process.exit(falhas ? 1 : 0);
