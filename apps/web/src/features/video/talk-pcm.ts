/** PCM16 helpers for dashcam cab audio (no DOM: also used by the Node tests). */

export const TALK_RATE = 8000;

/** PCM16 LE bytes → float samples (-1…1). An odd trailing byte is returned as `rest` for the next chunk. */
export function pcm16ToFloat(bytes: Uint8Array): { samples: Float32Array<ArrayBuffer>; rest: Uint8Array<ArrayBuffer> } {
  const n = bytes.length >> 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return { samples, rest: new Uint8Array(bytes.subarray(n * 2)) };
}

/** Float samples at `fromRate` → PCM16 LE at 8 kHz (box-filter downsampling, enough for speech). */
export function floatToPcm16(input: Float32Array, fromRate: number): Uint8Array {
  const ratio = fromRate / TALK_RATE;
  const n = Math.floor(input.length / ratio);
  const out = new Uint8Array(n * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < n; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end && j < input.length; j++) sum += input[j];
    const v = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(i * 2, Math.round(v * 32767), true);
  }
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Linear-interpolation resampling of float samples (8 kHz speech to the output device rate, e.g. 48 kHz). */
export function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array<ArrayBuffer> {
  if (fromRate === toRate || !input.length) return new Float32Array(input);
  const n = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(n);
  const step = fromRate / toRate;
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const j = Math.floor(x);
    const a = input[Math.min(j, input.length - 1)]!;
    const b = input[Math.min(j + 1, input.length - 1)]!;
    out[i] = a + (b - a) * (x - j);
  }
  return out;
}
