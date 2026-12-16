import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ehSaudacaoBasica,
  decidirPorteiro,
  montarRespostaPorteiro,
  saudacaoDoPeriodo,
} from "../lib/porteiro.ts";
import { humanoAtivoNaConversa } from "../lib/whatsapp.ts";

const AGORA = new Date("2026-12-16T13:00:00-03:00").getTime();
const haMin = (min: number, origem?: string) => ({
  timestamp: new Date(AGORA - min * 60_000).toISOString(),
  raw: origem ? { origem } : null,
});

test("saudação pura detecta", () => {
  for (const t of ["oi", "Oi!", "bom dia", "Boa tarde, tudo bem?", "boa noite",
    "olá", "tudo bem?", "oi gente", "eai", "como vai?", "OI OI", "bom dia 🙏"]) {
    assert.equal(ehSaudacaoBasica(t), true, t);
  }
});

test("pergunta junto NÃO é saudação (preço/estoque/horário o porteiro não responde)", () => {
  for (const t of ["oi, tem polo M?", "bom dia, quanto custa?", "boa tarde, vocês estão abertos?",
    "oi, quero ver as peças", "quanto é a camisa?", "tem tamanho G?", "obrigado",
    "oi, me manda foto", "", "👋", "boa tarde, a loja abre sábado?"]) {
    assert.equal(ehSaudacaoBasica(t), false, t);
  }
});

test("responde saudação sem resposta recente da loja", () => {
  const d = decidirPorteiro({ texto: "bom dia", ativo: true, enviadasRecentes: [], agoraMs: AGORA });
  assert.deepEqual(d, { responder: true, motivo: "saudacao" });
  // Resposta antiga da loja (ontem) não trava.
  const d2 = decidirPorteiro({ texto: "oi", ativo: true, enviadasRecentes: [haMin(60 * 30)], agoraMs: AGORA });
  assert.equal(d2.responder, true);
});

test("desligado, tarefa ativa e pergunta de preço não respondem", () => {
  assert.equal(decidirPorteiro({ texto: "oi", ativo: false, enviadasRecentes: [], agoraMs: AGORA }).motivo, "desligado");
  assert.equal(decidirPorteiro({ texto: "oi", ativo: true, tarefaAtiva: true, enviadasRecentes: [], agoraMs: AGORA }).motivo, "tarefa-ativa");
  assert.equal(decidirPorteiro({ texto: "oi, quanto custa a polo?", ativo: true, enviadasRecentes: [], agoraMs: AGORA }).motivo, "nao-e-saudacao");
});

test("cooldown: rajada de saudação só ganha uma resposta", () => {
  const d = decidirPorteiro({ texto: "oi", ativo: true, enviadasRecentes: [haMin(1, "porteiro")], agoraMs: AGORA });
  assert.deepEqual(d, { responder: false, motivo: "cooldown" });
  // 13h depois pode saudar de novo.
  const d2 = decidirPorteiro({ texto: "bom dia", ativo: true, enviadasRecentes: [haMin(60 * 13, "porteiro")], agoraMs: AGORA });
  assert.equal(d2.responder, true);
});

test("humano assumiu: porteiro para", () => {
  // Mensagem manual (sem origem) há 3h → humano está conduzindo.
  const d = decidirPorteiro({ texto: "oi", ativo: true, enviadasRecentes: [haMin(180)], agoraMs: AGORA });
  assert.deepEqual(d, { responder: false, motivo: "humano-assumiu" });
  // Mensagem manual gravada com origem 'humano' (atendimento manual) também para.
  const d2 = decidirPorteiro({ texto: "oi", ativo: true, enviadasRecentes: [haMin(180, "humano")], agoraMs: AGORA });
  assert.deepEqual(d2, { responder: false, motivo: "humano-assumiu" });
});

test("loja já respondeu há pouco (IA/qualificação): silêncio", () => {
  for (const origem of ["ia", "qualificacao"]) {
    const d = decidirPorteiro({ texto: "oi", ativo: true, enviadasRecentes: [haMin(10, origem)], agoraMs: AGORA });
    assert.deepEqual(d, { responder: false, motivo: "loja-respondeu-recente" }, origem);
  }
});

test("resposta padrão curta, por período, com nome quando tem", () => {
  assert.equal(saudacaoDoPeriodo(9), "Bom dia");
  assert.equal(saudacaoDoPeriodo(15), "Boa tarde");
  assert.equal(saudacaoDoPeriodo(20), "Boa noite");
  const manha = montarRespostaPorteiro({ nome: "Maria", agora: new Date("2026-12-16T09:00:00-03:00") });
  assert.equal(manha, "Bom dia, Maria! Tudo bem? Como posso te ajudar?");
  const tarde = montarRespostaPorteiro({ agora: new Date("2026-12-16T15:00:00-03:00") });
  assert.equal(tarde, "Boa tarde! Tudo bem? Como posso te ajudar?");
});

test("madrugada: horário só entra se configurado, nunca inventado", () => {
  const madrugada = new Date("2026-12-16T23:30:00-03:00");
  const comHorario = montarRespostaPorteiro({ horario: "Seg a Sáb, 8h às 18h", agora: madrugada });
  assert.match(comHorario, /Nosso horário é Seg a Sáb, 8h às 18h\./);
  const semHorario = montarRespostaPorteiro({ agora: madrugada });
  assert.equal(semHorario, "Boa noite! Tudo bem? Como posso te ajudar?");
  // Em horário comercial não despeja o horário na saudação.
  const comercial = montarRespostaPorteiro({ horario: "Seg a Sáb, 8h às 18h", agora: new Date("2026-12-16T10:00:00-03:00") });
  assert.doesNotMatch(comercial, /horário/i);
});

test("mensagem personalizada da loja manda, com {nome}", () => {
  const r = montarRespostaPorteiro({ nome: "João", mensagemPersonalizada: "Oi {nome}! Já te atendo 🙏" });
  assert.equal(r, "Oi João! Já te atendo 🙏");
  const semNome = montarRespostaPorteiro({ mensagemPersonalizada: "Oi {nome}! Já te atendo" });
  assert.equal(semNome, "Oi! Já te atendo");
});

test("saudação do porteiro não pausa o atendimento (não é humano)", () => {
  const msgs = [{ direcao: "enviada", timestamp: new Date().toISOString(), raw: { origem: "porteiro" } }];
  assert.equal(humanoAtivoNaConversa(msgs), false);
  const manual = [{ direcao: "enviada", timestamp: new Date().toISOString(), raw: null }];
  assert.equal(humanoAtivoNaConversa(manual), true);
});
