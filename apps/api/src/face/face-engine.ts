import { Injectable, Logger } from '@nestjs/common';
import { join } from 'node:path';
import sharp from 'sharp';
import { APP_ROOT } from '../config/env';

/**
 * Face match on our own server, with open-source models only (no cloud service):
 * - YuNet (face_detection_yunet_2023mar, MIT): finds the face and 5 points (eyes, nose, mouth corners).
 * - SFace (face_recognition_sface_2021dec int8, Apache 2.0): turns the aligned face into a face code of 128 numbers.
 * Two face codes of the same person have a cosine similarity of about 0.4–0.9; different people about 0–0.3
 * (OpenCV's threshold for SFace is 0.363). Photos are never kept by this class.
 */
export const FACE_MATCH_MIN = 0.363;
/** Head turn between the two check-in photos (nose offset / eye distance) that a flat printed photo can't fake. */
export const FACE_TURN_MIN = 0.1;
const DET_SIZE = 640;
const DET_SCORE_MIN = 0.7;
/** The ArcFace / SFace template: where the 5 points go in the 112 × 112 face. */
const TEMPLATE: [number, number][] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

export interface FoundFace {
  score: number;
  /** x, y, width, height in the upright image. */
  box: [number, number, number, number];
  points: [number, number][];
}

export interface FaceReading {
  /** How many faces were found (only the largest is used). */
  faces: number;
  face: FoundFace | null;
  /** Normalised face code (128 numbers), when a face was found. */
  code: number[] | null;
  /** Nose offset from the eyes' middle, in eye distances: 0 = straight, ± = turned. */
  turn: number;
  /** Face size against the photo's short side (too small = too far away). */
  size: number;
  /** A small square JPEG of the face for the admin (null without a face). */
  thumb: Buffer | null;
}

type Ort = typeof import('onnxruntime-node');
type Session = import('onnxruntime-node').InferenceSession;

@Injectable()
export class FaceEngine {
  private readonly log = new Logger(FaceEngine.name);
  private sessions: Promise<{ ort: Ort; det: Session; rec: Session }> | null = null;

  private load(): Promise<{ ort: Ort; det: Session; rec: Session }> {
    this.sessions ??= (async () => {
      const ort = await import('onnxruntime-node');
      const opts = { logSeverityLevel: 3 as const, intraOpNumThreads: 2 };
      const dir = join(APP_ROOT, 'models', 'face');
      const det = await ort.InferenceSession.create(join(dir, 'face_detection_yunet_2023mar.onnx'), opts);
      const rec = await ort.InferenceSession.create(join(dir, 'face_recognition_sface_2021dec_int8.onnx'), opts);
      this.log.log('Face models loaded');
      return { ort, det, rec };
    })().catch((e: unknown) => {
      this.sessions = null;
      throw e;
    });
    return this.sessions;
  }

  /** Reads one photo: the largest face, its face code and how far the head is turned. */
  async read(photo: Buffer): Promise<FaceReading> {
    const { ort, det, rec } = await this.load();
    const { data, info } = await sharp(photo, { failOn: 'error', limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;
    const scale = DET_SIZE / Math.max(w, h);
    const nw = Math.max(1, Math.round(w * scale));
    const nh = Math.max(1, Math.round(h * scale));
    const small = await sharp(data, { raw: { width: w, height: h, channels: 3 } }).resize(nw, nh).raw().toBuffer();
    // NCHW, BGR, 0–255, padded with black to 640 × 640.
    const plane = DET_SIZE * DET_SIZE;
    const input = new Float32Array(3 * plane);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        const i = (y * nw + x) * 3;
        const o = y * DET_SIZE + x;
        input[o] = small[i + 2];
        input[plane + o] = small[i + 1];
        input[2 * plane + o] = small[i];
      }
    const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, DET_SIZE, DET_SIZE]) });
    const found = decodeYunet((n) => out[n].data as Float32Array).map((f) => ({
      score: f.score,
      box: f.box.map((v) => v / scale) as [number, number, number, number],
      points: f.points.map(([x, y]) => [x / scale, y / scale] as [number, number]),
    }));
    if (!found.length) return { faces: 0, face: null, code: null, turn: 0, size: 0, thumb: null };
    const face = found.reduce((a, b) => (b.box[2] * b.box[3] > a.box[2] * a.box[3] ? b : a));
    const aligned = alignFace(data, w, h, face.points);
    const recIn = new Float32Array(3 * 112 * 112);
    for (let i = 0; i < 112 * 112; i++) {
      recIn[i] = aligned[i * 3];
      recIn[112 * 112 + i] = aligned[i * 3 + 1];
      recIn[2 * 112 * 112 + i] = aligned[i * 3 + 2];
    }
    const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', recIn, [1, 3, 112, 112]) });
    const code = normalise(Array.from(r[rec.outputNames[0]].data as Float32Array));
    const thumb = await sharp(Buffer.from(aligned), { raw: { width: 112, height: 112, channels: 3 } }).resize(160, 160).jpeg({ quality: 80 }).toBuffer();
    return { faces: found.length, face, code, turn: headTurn(face.points), size: Math.max(face.box[2], face.box[3]) / Math.min(w, h), thumb };
  }
}

/** Cosine similarity of two normalised face codes. */
export function faceSimilarity(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i] * b[i];
  return s;
}

/** Best similarity of a face code against a person's registered codes. */
export function bestMatch(code: number[], registered: number[][]): number {
  return registered.reduce((m, r) => Math.max(m, faceSimilarity(code, r)), -1);
}

export function normalise(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

/** Nose offset from the eyes' middle in eye distances (points: right eye, left eye, nose, mouth right, mouth left). */
export function headTurn(points: [number, number][]): number {
  const [re, le, nose] = points;
  const mx = (re[0] + le[0]) / 2;
  const my = (re[1] + le[1]) / 2;
  const ex = le[0] - re[0];
  const ey = le[1] - re[1];
  const d = Math.hypot(ex, ey) || 1;
  // Along the eye line, so a tilted head doesn't count as turned.
  return ((nose[0] - mx) * ex + (nose[1] - my) * ey) / (d * d);
}

/** YuNet 2023mar outputs → faces above the score, after non-maximum suppression (640 × 640 input). */
export function decodeYunet(get: (name: string) => Float32Array): FoundFace[] {
  const faces: FoundFace[] = [];
  for (const stride of [8, 16, 32]) {
    const cols = DET_SIZE / stride;
    const rows = DET_SIZE / stride;
    const cls = get(`cls_${stride}`);
    const obj = get(`obj_${stride}`);
    const bbox = get(`bbox_${stride}`);
    const kps = get(`kps_${stride}`);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const score = Math.sqrt(Math.min(Math.max(cls[i], 0), 1) * Math.min(Math.max(obj[i], 0), 1));
        if (score < DET_SCORE_MIN) continue;
        const cx = (c + bbox[i * 4]) * stride;
        const cy = (r + bbox[i * 4 + 1]) * stride;
        const bw = Math.exp(bbox[i * 4 + 2]) * stride;
        const bh = Math.exp(bbox[i * 4 + 3]) * stride;
        const points: [number, number][] = [];
        for (let n = 0; n < 5; n++) points.push([(kps[i * 10 + 2 * n] + c) * stride, (kps[i * 10 + 2 * n + 1] + r) * stride]);
        faces.push({ score, box: [cx - bw / 2, cy - bh / 2, bw, bh], points });
      }
  }
  faces.sort((a, b) => b.score - a.score);
  const kept: FoundFace[] = [];
  for (const f of faces) if (kept.every((k) => iou(k.box, f.box) < 0.3)) kept.push(f);
  return kept;
}

function iou(a: [number, number, number, number], b: [number, number, number, number]): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a[2] * a[3] + b[2] * b[3] - inter || 1);
}

/** Least-squares similarity (scale, turn, shift) taking the 5 points onto the template; returns [a, b, tx, ty]. */
export function similarityTo(src: [number, number][], dst: [number, number][] = TEMPLATE): [number, number, number, number] {
  const n = src.length;
  const sm = src.reduce((m, p) => [m[0] + p[0] / n, m[1] + p[1] / n], [0, 0]);
  const dm = dst.reduce((m, p) => [m[0] + p[0] / n, m[1] + p[1] / n], [0, 0]);
  let num1 = 0;
  let num2 = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sm[0];
    const py = src[i][1] - sm[1];
    const qx = dst[i][0] - dm[0];
    const qy = dst[i][1] - dm[1];
    num1 += px * qx + py * qy;
    num2 += px * qy - py * qx;
    den += px * px + py * py;
  }
  const a = num1 / (den || 1);
  const b = num2 / (den || 1);
  return [a, b, dm[0] - (a * sm[0] - b * sm[1]), dm[1] - (b * sm[0] + a * sm[1])];
}

/** The 112 × 112 RGB face (bilinear) that SFace expects. */
export function alignFace(rgb: Buffer, w: number, h: number, points: [number, number][]): Uint8Array {
  const [a, b, tx, ty] = similarityTo(points);
  const k = a * a + b * b || 1;
  const out = new Uint8Array(112 * 112 * 3);
  for (let v = 0; v < 112; v++)
    for (let u = 0; u < 112; u++) {
      const dx = u - tx;
      const dy = v - ty;
      const x = (a * dx + b * dy) / k;
      const y = (-b * dx + a * dy) / k;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      for (let ch = 0; ch < 3; ch++) {
        const px = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : rgb[(yy * w + xx) * 3 + ch]);
        const val = px(x0, y0) * (1 - fx) * (1 - fy) + px(x0 + 1, y0) * fx * (1 - fy) + px(x0, y0 + 1) * (1 - fx) * fy + px(x0 + 1, y0 + 1) * fx * fy;
        out[(v * 112 + u) * 3 + ch] = Math.round(val);
      }
    }
  return out;
}
