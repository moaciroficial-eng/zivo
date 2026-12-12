import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  VELOCIDADES_AUDIO,
  proximaVelocidade,
  velocidadeValida,
  rotuloVelocidade,
  fmtTempoAudio,
  fracaoNaBarra,
  barrasOndaAudio,
} from '../lib/player-audio.ts'

test('velocidade: toque gira 1x -> 1,5x -> 2x -> 1x', () => {
  assert.deepEqual([...VELOCIDADES_AUDIO], [1, 1.5, 2])
  assert.equal(proximaVelocidade(1), 1.5)
  assert.equal(proximaVelocidade(1.5), 2)
  assert.equal(proximaVelocidade(2), 1)
  assert.equal(proximaVelocidade(3), 1)
  assert.equal(rotuloVelocidade(1), '1x')
  assert.equal(rotuloVelocidade(1.5), '1,5x')
  assert.equal(rotuloVelocidade(2), '2x')
})

test('velocidade guardada: só aceita as oferecidas', () => {
  assert.equal(velocidadeValida('1.5'), 1.5)
  assert.equal(velocidadeValida(2), 2)
  assert.equal(velocidadeValida('9'), 1)
  assert.equal(velocidadeValida(null), 1)
  assert.equal(velocidadeValida('lixo'), 1)
})

test('tempo: m:ss, h:mm:ss e desconhecido sem inventar', () => {
  assert.equal(fmtTempoAudio(0), '0:00')
  assert.equal(fmtTempoAudio(7.9), '0:07')
  assert.equal(fmtTempoAudio(92), '1:32')
  assert.equal(fmtTempoAudio(3723), '1:02:03')
  assert.equal(fmtTempoAudio(null), '--:--')
  assert.equal(fmtTempoAudio(undefined), '--:--')
  assert.equal(fmtTempoAudio(NaN), '--:--')
  assert.equal(fmtTempoAudio(Infinity), '--:--')
  assert.equal(fmtTempoAudio(-3), '--:--')
})

test('seek: fração do clique fica entre 0 e 1', () => {
  assert.equal(fracaoNaBarra(150, 100, 200), 0.25)
  assert.equal(fracaoNaBarra(50, 100, 200), 0)
  assert.equal(fracaoNaBarra(999, 100, 200), 1)
  assert.equal(fracaoNaBarra(150, 100, 0), 0)
})

test('onda: mesmo áudio, mesma onda; alturas dentro do desenho', () => {
  const a = barrasOndaAudio('https://exemplo/audios/123.ogg')
  const b = barrasOndaAudio('https://exemplo/audios/123.ogg')
  const c = barrasOndaAudio('https://exemplo/audios/456.ogg')
  assert.equal(a.length, 28)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
  for (const altura of a) assert.ok(altura >= 0.25 && altura <= 1)
})
