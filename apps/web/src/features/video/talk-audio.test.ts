import assert from 'node:assert/strict';
import { test } from 'node:test';
import { floatToPcm16, pcm16ToFloat, resampleLinear, toBase64 } from './talk-pcm.ts';

test('PCM16 LE to floats keeps an odd trailing byte', () => {
  const { samples, rest } = pcm16ToFloat(new Uint8Array([0x00, 0x40, 0x00, 0xc0, 0x7f]));
  assert.deepEqual(Array.from(samples), [0.5, -0.5]);
  assert.deepEqual(Array.from(rest), [0x7f]);
});

test('downsamples 48 kHz floats to 8 kHz PCM16', () => {
  const out = floatToPcm16(new Float32Array(4800).fill(0.5), 48000);
  assert.equal(out.length, 1600);
  assert.equal(new DataView(out.buffer).getInt16(0, true), Math.round(0.5 * 32767));
});

test('clips out-of-range samples', () => {
  const view = new DataView(floatToPcm16(new Float32Array([2, -2]), 8000).buffer);
  assert.equal(view.getInt16(0, true), 32767);
  assert.equal(view.getInt16(2, true), -32767);
});

test('base64-encodes bytes', () => {
  assert.equal(toBase64(new Uint8Array([1, 2, 3])), 'AQID');
});

test('resampleLinear: 8 kHz speech to the device rate keeps duration and level', () => {
  const input = new Float32Array(80).fill(0.5);
  const out = resampleLinear(input, 8000, 48000);
  assert.equal(out.length, 480);
  assert.ok(out.every((v) => Math.abs(v - 0.5) < 1e-6));
  assert.equal(resampleLinear(input, 8000, 8000).length, 80);
});
