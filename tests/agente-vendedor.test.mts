import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classificarMensagem, conversaPendente, envioAutorizado,
  estadoVendedor, rawComEstadoVendedor,
} from "../lib/agente-vendedor.ts";

test("saudação pura é básico, sem dono", () => {
  for (const t of ["oi", "Bom dia", "boa tarde, tudo bem?", "fala meu jovem, beleza?"]) {
    const c = classificarMensagem(t);
    assert.equal(c.tipo, "basico", t);
    assert.equal(c.precisa_dono, false, t);
  }
});

test("pergunta de venda conduz com estoque real", () => {
  for (const t of ["tem polo M?", "quanto custa a camiseta branca?", "quero uma calça 42", "manda foto das bermudas"]) {
    const c = classificarMensagem(t);
    assert.equal(c.tipo, "venda", t);
    assert.equal(c.precisa_dono, false, t);
  }
});

test("reserva separada precisa do dono (caso Elisandro)", () => {
  const c = classificarMensagem("Fala meu jovem, beleza? Viu, a minha camiseta tá reservada? Eu fui dois dias aí, tava fechado. Tá ainda reservada ou não?");
  assert.equal(c.tipo, "precisa_dono");
  assert.equal(c.precisa_dono, true);
  assert.match(c.pergunta_pro_dono ?? "", /reservada/);
});

test("decisão do dono trava: desconto, crediário, troca, pagamento, entrega, condicional", () => {
  for (const t of [
    "faz por 200 pra mim?", "posso levar no fiado?", "quero trocar, ficou grande",
    "já fiz o pix, confere aí", "vocês entregam aqui no bairro?", "posso levar condicional pra provar?",
  ]) {
    assert.equal(classificarMensagem(t).precisa_dono, true, t);
  }
});

test("encerramento não chama de novo", () => {
  for (const t of ["Blz", "ta bom obg", "obrigado!", "valeu"]) {
    assert.equal(classificarMensagem(t).tipo, "encerrado", t);
  }
});

test("trava de envio: precisa_dono só com dono_aprovou", () => {
  const c = classificarMensagem("minha peça tá separada?");
  assert.equal(envioAutorizado(c, "estoque_confirmado").ok, false);
  assert.equal(envioAutorizado(c, "saudacao").ok, false);
  assert.equal(envioAutorizado(c, "dono_aprovou").ok, true);
  assert.equal(envioAutorizado(c, "regra_inventada").ok, false);
  assert.equal(envioAutorizado(c, undefined).ok, false);
});

test("trava de envio: venda e básico com regra aprovada", () => {
  assert.equal(envioAutorizado(classificarMensagem("tem polo M?"), "estoque_confirmado").ok, true);
  assert.equal(envioAutorizado(classificarMensagem("oi"), "saudacao").ok, true);
  assert.equal(envioAutorizado(classificarMensagem("Blz"), "saudacao").ok, false);
});

test("fila: última do cliente entra; resolvido/ignorado e loja por último saem", () => {
  assert.equal(conversaPendente({ direcao: "recebida", raw: {} }), true);
  assert.equal(conversaPendente({ direcao: "enviada", raw: {} }), false);
  assert.equal(conversaPendente({ direcao: "recebida", raw: { agente_vendedor: { estado: "resolvido" } } }), false);
  assert.equal(conversaPendente({ direcao: "recebida", raw: { agente_vendedor: { estado: "ignorado" } } }), false);
  assert.equal(conversaPendente({ direcao: "recebida", raw: { agente_vendedor: { estado: "aguardando_dono" } } }), true);
  assert.equal(conversaPendente(null), false);
});

test("estado grava no raw sem apagar o resto", () => {
  const raw = rawComEstadoVendedor(
    { audio: { audioUrl: "u", transcricao: "oi" } },
    "aguardando_dono", "2026-12-16T14:00:00.000Z", { pergunta: "tá separada?" },
  );
  assert.equal(estadoVendedor(raw), "aguardando_dono");
  assert.equal((raw.audio as { transcricao: string }).transcricao, "oi");
});
