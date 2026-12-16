import { test } from "node:test";
import assert from "node:assert/strict";
import {
  audioPendente, validarTranscricao, rawComTranscricao,
  rawComErroTranscricao, janela24hAberta,
} from "../lib/audio-transcricao.ts";

const rawPendente = { audio: { audioUrl: "https://x/a.ogg", transcricao_status: "pendente" } };

test("áudio recebido pendente entra na fila", () => {
  assert.equal(audioPendente({ tipo: "audio", direcao: "recebida", raw: rawPendente }), true);
  // antigo, sem status, também entra
  assert.equal(audioPendente({ tipo: "audio", direcao: "recebida", raw: { audio: { audioUrl: "https://x/a.ogg" } } }), true);
});

test("não entra: enviado, já transcrito, sem arquivo, texto", () => {
  assert.equal(audioPendente({ tipo: "audio", direcao: "enviada", raw: rawPendente }), false);
  assert.equal(audioPendente({ tipo: "audio", direcao: "recebida", raw: { audio: { audioUrl: "u", transcricao: "oi", transcricao_status: "pronta" } } }), false);
  assert.equal(audioPendente({ tipo: "audio", direcao: "recebida", raw: { audio: {} } }), false);
  assert.equal(audioPendente({ tipo: "texto", direcao: "recebida", raw: rawPendente }), false);
  assert.equal(audioPendente({ tipo: "audio", direcao: "recebida", raw: { audio: { audioUrl: "u", transcricao_status: "erro" } } }), false);
});

test("valida transcrição", () => {
  assert.deepEqual(validarTranscricao("  tem polo M? "), { ok: true, texto: "tem polo M?" });
  assert.equal(validarTranscricao("").ok, false);
  assert.equal(validarTranscricao(null).ok, false);
  assert.equal(validarTranscricao("x".repeat(4001)).ok, false);
});

test("grava transcrição preservando audioUrl", () => {
  const r = rawComTranscricao(rawPendente, "tem polo M?", "2026-12-16T13:00:00Z") as any;
  assert.equal(r.audio.audioUrl, "https://x/a.ogg");
  assert.equal(r.audio.transcricao, "tem polo M?");
  assert.equal(r.audio.transcricao_status, "pronta");
  const e = rawComErroTranscricao(rawPendente, "arquivo corrompido", "2026-12-16T13:00:00Z") as any;
  assert.equal(e.audio.transcricao_status, "erro");
  assert.equal(e.audio.audioUrl, "https://x/a.ogg");
});

test("janela de 24h", () => {
  const agora = new Date("2026-12-16T13:00:00-03:00").getTime();
  assert.equal(janela24hAberta("2026-12-16T12:00:00-03:00", agora), true);
  assert.equal(janela24hAberta("2026-12-15T12:00:00-03:00", agora), false);
  assert.equal(janela24hAberta(null, agora), false);
});
