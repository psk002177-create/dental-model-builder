import { ShapeUtils, Vector2 } from 'three';
import { fromFrame, toFrame } from './frame';
import { boundaryLoops, flipWinding, signedVolume, transformPoint, type Arch, type Frame, type IndexedMesh } from './mesh';

export const DEFAULT_MIN_BASE = 3;
export const DEFAULT_MIN_HEIGHT = 15;

/**
 * Distance from the occlusal plane to the base floor: deepest point of the cut model
 * (lower: lowest frame z, upper: highest) + minBase, but at least minHeight.
 */
export function autoHeight(cut: IndexedMesh, frame: Frame, arch: Arch,
  opts: { minBase?: number; minHeight?: number } = {}): number {
  const minBase = opts.minBase ?? DEFAULT_MIN_BASE, minHeight = opts.minHeight ?? DEFAULT_MIN_HEIGHT;
  const T = toFrame(frame);
  let deepest = 0;
  for (let v = 0; v < cut.positions.length / 3; v++) {
    const z = transformPoint(T, cut.positions.subarray(3 * v, 3 * v + 3))[2];
    deepest = Math.max(deepest, arch === 'lower' ? -z : z);
  }
  return Math.max(minHeight, deepest + minBase);
}

type P2 = [number, number];

const orient = (p: P2, q: P2, r: P2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

/** True if the closed polygon has no crossing non-adjacent edges. */
export function isSimplePolygon(pts: P2[]): boolean {
  const n = pts.length;
  const segs = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    return { i, p, q, minX: Math.min(p[0], q[0]), maxX: Math.max(p[0], q[0]) };
  }).sort((a, b) => a.minX - b.minX);
  for (let s = 0; s < n; s++) {
    const A = segs[s];
    for (let t = s + 1; t < n && segs[t].minX <= A.maxX; t++) {
      const B = segs[t];
      const d = Math.abs(A.i - B.i);
      if (d <= 1 || d === n - 1) continue;
      const o1 = orient(A.p, A.q, B.p), o2 = orient(A.p, A.q, B.q), o3 = orient(B.p, B.q, A.p), o4 = orient(B.p, B.q, A.q);
      if (o1 * o2 < 0 && o3 * o4 < 0) return false;
    }
  }
  return true;
}

function laplace(pts: P2[], f: number): P2[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    return [p[0] + f * ((a[0] + b[0]) / 2 - p[0]), p[1] + f * ((a[1] + b[1]) / 2 - p[1])];
  });
}

/** Taubin λ|μ smoothing: spreads clustered points without shrinking the outline. */
const smooth = (pts: P2[]) => laplace(laplace(pts, 0.5), -0.53);

function triangulate(poly: P2[]): number[][] | null {
  if (!isSimplePolygon(poly)) return null;
  const faces = ShapeUtils.triangulateShape(poly.map((p) => new Vector2(p[0], p[1])), []);
  return faces.length === poly.length - 2 ? faces : null;
}

const area2 = (pts: P2[]) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);

function resample(pts: P2[], m: number): { poly: P2[]; param: number[] } {
  const n = pts.length;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    cum.push(cum[i] + Math.hypot(q[0] - p[0], q[1] - p[1]));
  }
  const total = cum[n];
  const param = cum.slice(0, n).map((c) => c / total);
  const poly: P2[] = [];
  let j = 0;
  for (let k = 0; k < m; k++) {
    const t = (total * k) / m;
    while (cum[j + 1] < t) j++;
    const seg = cum[j + 1] - cum[j];
    const f = seg > 0 ? (t - cum[j]) / seg : 0;
    const p = pts[j], q = pts[(j + 1) % n];
    poly.push([p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])]);
  }
  return { poly, param };
}

/**
 * Close the cut model into a solid: walls from the trim loop down (frame z) to a flat floor at
 * z = -height (lower) / +height (upper), floor capped. The floor outline is the trim loop projected onto
 * the floor plane, resampled evenly by length (so vertical walls don't collapse to one point) and smoothed
 * until it is a simple polygon. Walls zip the trim loop to the floor outline by matching arc length.
 * Extra small boundary loops (scan holes) are fan-filled.
 * Original vertices keep their indices and exact positions; floor vertices are appended in outline order.
 * If the scan's faces were inverted the closed solid comes out inside-out; it is then flipped as a whole.
 */
export function extrudeToBase(cut: IndexedMesh, frame: Frame, arch: Arch, heightMm: number): IndexedMesh {
  const loops = boundaryLoops(cut);
  if (!loops.length) throw new Error('모델 가장자리를 찾을 수 없습니다');
  const L = loops[0];
  const n = L.length;
  const T = toFrame(frame), F = fromFrame(frame);
  const floorZ = arch === 'lower' ? -heightMm : heightMm;
  const proj: P2[] = Array.from(L, (v) => {
    const q = transformPoint(T, cut.positions.subarray(3 * v, 3 * v + 3));
    return [q[0], q[1]] as P2;
  });
  const M = Math.min(4000, Math.max(64, Math.round(n / 2)));
  const { poly: start, param } = resample(proj, M);
  let poly = start;
  let faces = triangulate(poly);
  for (let it = 0; it < 500 && !faces; it++) { poly = smooth(poly); faces = triangulate(poly); }
  if (!faces) throw new Error('바닥 외곽선이 꼬여서 베이스를 만들 수 없습니다. 다듬는 선을 수정해 주세요');

  const nv = cut.positions.length / 3;
  const pos = Array.from(cut.positions);
  const idx = Array.from(cut.indices);
  for (const p of poly) pos.push(...transformPoint(F, [p[0], p[1], floorZ]));
  const top = (i: number) => L[i % n];
  const bot = (j: number) => nv + (j % M);
  const tTop = (i: number) => (i >= n ? 1 : param[i]);
  const tBot = (j: number) => (j >= M ? 1 : j / M);
  let i = 0, j = 0;
  while (i < n || j < M) {
    if (j >= M || (i < n && tTop(i + 1) <= tBot(j + 1))) { idx.push(top(i + 1), top(i), bot(j)); i++; }
    else { idx.push(top(i), bot(j), bot(j + 1)); j++; }
  }
  const S = area2(poly);
  for (const [a, b, c] of faces) {
    const s = orient(poly[a], poly[b], poly[c]);
    if (Math.sign(s) === Math.sign(S)) idx.push(nv + c, nv + b, nv + a);
    else idx.push(nv + a, nv + b, nv + c);
  }
  // fan-fill remaining holes
  for (const hole of loops.slice(1)) {
    const c = [0, 0, 0];
    for (const v of hole) for (let k = 0; k < 3; k++) c[k] += cut.positions[3 * v + k] / hole.length;
    const ci = pos.length / 3;
    pos.push(...c);
    for (let k = 0; k < hole.length; k++) idx.push(hole[(k + 1) % hole.length], hole[k], ci);
  }
  const solid = { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
  return signedVolume(solid) < 0 ? flipWinding(solid) : solid;
}
