import { test } from "node:test";
import assert from "node:assert/strict";
import { ehOggOpus, TIPO_AUDIO_META } from "../lib/whatsapp.ts";

/* Regressão 2026-12-17: áudio do dono pra Denise falhou com 131053
   porque foi enviado por link e o storage serve "audio/ogg" sem o
   parâmetro codecs. O envio agora sobe a mídia direto pra Meta
   declarando o tipo completo e confere a assinatura antes. */

function bytesDe(texto: string, tamanho = 64): Uint8Array {
  const bytes = new Uint8Array(tamanho);
  bytes.set(new TextEncoder().encode(texto));
  return bytes;
}

test("tipo declarado pra Meta é o completo, com codecs", () => {
  assert.equal(TIPO_AUDIO_META, "audio/ogg; codecs=opus");
});

test("aceita OGG com OpusHead", () => {
  assert.equal(ehOggOpus(bytesDe("OggS....OpusHead")), true);
});

test("recusa mp4 disfarçado de ogg", () => {
  assert.equal(ehOggOpus(bytesDe("....ftypiso5....")), false);
});

test("recusa OGG sem Opus (ex.: Vorbis)", () => {
  assert.equal(ehOggOpus(bytesDe("OggS....vorbis")), false);
});

test("recusa arquivo vazio/curto", () => {
  assert.equal(ehOggOpus(new Uint8Array(0)), false);
  assert.equal(ehOggOpus(bytesDe("OggS", 8)), false);
});
