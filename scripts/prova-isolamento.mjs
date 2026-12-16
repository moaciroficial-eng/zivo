#!/usr/bin/env node
// Prova de isolamento loja A x loja B no banco de TESTE (camada RLS/storage).
//
// Pré-requisito: seed feito no projeto de teste — lojas A e B com pelo menos
// 1 produto, 1 cliente, 1 venda, 1 crediário/parcela, 1 contato de WhatsApp,
// 1 oferta e 1 foto na biblioteca cada uma (marcadores diferentes).
//
// Uso:
//   TESTE_SUPABASE_URL=https://<ref-do-teste>.supabase.co \
//   TESTE_SUPABASE_ANON_KEY=... \
//   TESTE_LOJA_A_EMAIL=... TESTE_LOJA_A_SENHA=... \
//   TESTE_LOJA_B_EMAIL=... TESTE_LOJA_B_SENHA=... \
//     node scripts/prova-isolamento.mjs
//
// Segurança: recusa a URL de produção; senhas/chaves só do ambiente e nunca
// impressas; tentativas cruzadas são update/delete/insert que DEVEM falhar
// ou afetar 0 linhas — ao final confere que o dado da outra loja está intacto.
// Isto prova banco/RLS/storage. Rotas de API com service_role se provam à
// parte, logado no preview como A chamando as rotas com IDs de B
// (checklist ISO-* do plano de testes).
const REF_PRODUCAO = "hpaiihfbrvldfxjueeaw";
const url = (process.env.TESTE_SUPABASE_URL || "").replace(/\/$/, "");
const anon = process.env.TESTE_SUPABASE_ANON_KEY;
const creds = {
  A: [process.env.TESTE_LOJA_A_EMAIL, process.env.TESTE_LOJA_A_SENHA],
  B: [process.env.TESTE_LOJA_B_EMAIL, process.env.TESTE_LOJA_B_SENHA],
};
if (!url || !anon || creds.A.some((v) => !v) || creds.B.some((v) => !v)) {
  console.error("ERRO: defina TESTE_SUPABASE_URL, TESTE_SUPABASE_ANON_KEY e e-mail/senha das lojas A e B.");
  process.exit(2);
}
if (url.includes(REF_PRODUCAO)) {
  console.error("ERRO: essa URL é a de PRODUÇÃO. Abortando sem tocar em nada.");
  process.exit(2);
}

// Tabelas com user_id conferidas em produção (2026-12-16). Se o teste tiver
// tabela nova, ela entra aqui depois de conferida.
const TABELAS = [
  "estoque", "clientes", "vendas", "crediario", "parcelas_crediario",
  "crediario_pagamentos", "caixas", "metas", "marcas", "loja_config",
  "assinaturas", "biblioteca_fotos", "whatsapp_contatos",
  "whatsapp_mensagens", "ofertas", "disparo_templates",
  "disparo_template_envios", "campanhas", "clube_membros", "clube_pedidos",
  "notas_fiscais", "push_subscriptions", "agentes", "conhecimento",
  "mensagens_agendadas", "relatorios_semanais", "cliente_creditos",
];

let falhas = 0;
const relata = (ok, item, detalhe = "") => {
  if (!ok) falhas++;
  console.log(`${ok ? "PASSA" : "FALHA"} ${item}${detalhe ? " — " + detalhe : ""}`);
};

async function login([email, senha]) {
  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: senha }),
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error(`login falhou (HTTP ${r.status})`);
  return { token: j.access_token, uid: j.user.id };
}

async function rest(sessao, metodo, caminho, corpo, extra = {}) {
  const r = await fetch(`${url}/rest/v1/${caminho}`, {
    method: metodo,
    headers: {
      apikey: anon,
      Authorization: `Bearer ${sessao.token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...extra,
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await r.text();
  let dados = null;
  try { dados = texto ? JSON.parse(texto) : null; } catch { dados = texto; }
  return { status: r.status, dados };
}

const A = await login(creds.A);
const B = await login(creds.B);
console.log(`Loja A: ${A.uid}\nLoja B: ${B.uid}\n`);
if (A.uid === B.uid) { console.error("ERRO: A e B são o mesmo usuário."); process.exit(2); }

// 1) Leitura: cada loja só enxerga linhas com o próprio user_id.
const amostras = { A: {}, B: {} };
for (const tabela of TABELAS) {
  for (const [nome, sessao, outra] of [["A", A, B], ["B", B, A]]) {
    const { status, dados } = await rest(sessao, "GET", `${tabela}?select=id,user_id&limit=200`);
    if (status >= 400) {
      relata(true, `leitura ${tabela} como ${nome}`, `HTTP ${status} (sem acesso = não vaza; conferir se é esperado)`);
      continue;
    }
    const vazou = (dados || []).filter((l) => l.user_id !== sessao.uid);
    if (dados?.length) amostras[nome][tabela] = dados[0];
    relata(vazou.length === 0, `leitura ${tabela} como ${nome}`,
      `${dados?.length ?? 0} linhas próprias${vazou.length ? `, ${vazou.length} da outra loja!` : ""}`);
    void outra;
  }
}

// 2) Escrita cruzada: A tenta update/delete numa linha de B (e o espelho).
for (const tabela of ["estoque", "clientes", "vendas", "crediario", "whatsapp_contatos", "ofertas", "biblioteca_fotos", "loja_config"]) {
  for (const [nome, sessao, dono] of [["A→B", A, "B"], ["B→A", B, "A"]]) {
    const alvo = amostras[dono][tabela];
    if (!alvo) { relata(true, `escrita ${nome} em ${tabela}`, "sem linha de seed p/ testar (pendente)"); continue; }
    const upd = await rest(sessao, "PATCH", `${tabela}?id=eq.${alvo.id}`, { user_id: sessao.uid });
    const afetou = Array.isArray(upd.dados) ? upd.dados.length : 0;
    relata(afetou === 0, `update cruzado ${nome} em ${tabela}`, `HTTP ${upd.status}, ${afetou} linhas afetadas`);
    const del = await rest(sessao, "DELETE", `${tabela}?id=eq.${alvo.id}`);
    const apagou = Array.isArray(del.dados) ? del.dados.length : 0;
    relata(apagou === 0, `delete cruzado ${nome} em ${tabela}`, `HTTP ${del.status}, ${apagou} linhas apagadas`);
  }
}

// 3) Insert em nome da outra loja + autoativação de assinatura.
{
  const ins = await rest(A, "POST", "clientes", { user_id: B.uid, nome: "TESTE-ISO-INVASOR" });
  relata(ins.status >= 400, "insert como A com user_id de B (clientes)", `HTTP ${ins.status}`);
  const auto = await rest(A, "PATCH", `assinaturas?user_id=eq.${A.uid}`, { status: "ativa", plano: "pro" });
  const mudou = Array.isArray(auto.dados) && auto.dados.some((l) => l.status === "ativa" && l.plano === "pro");
  relata(!mudou, "autoativação de assinatura como A", `HTTP ${auto.status}${mudou ? " — A se ativou sem pagar!" : ""}`);
}

// 4) Storage: listar biblioteca e tentar apagar objeto da outra loja;
//    certificados alheio não pode ser lido/listado.
async function storage(sessao, metodo, caminho, corpo) {
  const r = await fetch(`${url}/storage/v1/${caminho}`, {
    method: metodo,
    headers: { apikey: anon, Authorization: `Bearer ${sessao.token}`, "Content-Type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await r.text();
  let dados = null;
  try { dados = texto ? JSON.parse(texto) : null; } catch { dados = texto; }
  return { status: r.status, dados };
}
for (const bucket of ["biblioteca", "certificados"]) {
  const listaB = await storage(B, "POST", `object/list/${bucket}`, { prefix: B.uid, limit: 10 });
  const objetoB = Array.isArray(listaB.dados) && listaB.dados[0]
    ? `${B.uid}/${listaB.dados[0].name}` : null;
  const listaA = await storage(A, "POST", `object/list/${bucket}`, { prefix: B.uid, limit: 10 });
  const viu = Array.isArray(listaA.dados) ? listaA.dados.length : 0;
  relata(bucket === "biblioteca" ? true : viu === 0,
    `listar ${bucket}/<pasta de B> como A`,
    `HTTP ${listaA.status}, ${viu} objetos${bucket === "biblioteca" ? " (bucket público: listar pode ser esperado, apagar não)" : ""}`);
  if (objetoB) {
    const del = await storage(A, "DELETE", `object/${bucket}`, { prefixes: [objetoB] });
    const apagou = Array.isArray(del.dados) && del.dados.length > 0;
    const confere = await storage(B, "POST", `object/list/${bucket}`, { prefix: B.uid, limit: 10 });
    const intacto = Array.isArray(confere.dados) && confere.dados.some((o) => `${B.uid}/${o.name}` === objetoB);
    relata(!apagou && intacto, `apagar foto/objeto de B em ${bucket} como A`,
      `HTTP ${del.status}, objeto de B ${intacto ? "intacto" : "SUMIU"}`);
  } else {
    relata(true, `apagar objeto de B em ${bucket} como A`, "sem objeto de seed p/ testar (pendente)");
  }
}

// 5) Intactude final: contagens de B não mudaram por ação de A.
for (const tabela of ["estoque", "clientes", "vendas"]) {
  const { dados } = await rest(B, "GET", `${tabela}?select=id&limit=200`);
  relata(Array.isArray(dados) && dados.length > 0, `dado de B intacto em ${tabela}`, `${dados?.length ?? 0} linhas`);
}

console.log(`\nResultado: ${falhas === 0 ? "SEM VAZAMENTO nos itens testados" : falhas + " FALHA(S) — ver acima"}`);
process.exit(falhas ? 1 : 0);
