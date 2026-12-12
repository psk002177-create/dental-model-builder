import { ShapeUtils, Vector2 } from 'three';
import { fromFrame, toFrame } from './frame';
import { boundaryLoops, loopLengthMm, flipWinding, signedVolume, transformPoint, type Arch, type Frame, type IndexedMesh } from './mesh';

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
 * Outline of everything the model covers seen from above (frame xy): rasterise the projected triangles,
 * close small gaps, fill enclosed areas, keep the largest piece and trace its border. The result is a simple
 * polygon with m points, oriented like `ref` and starting at the point nearest ref[0].
 */
function footprintOutline(m: IndexedMesh, T: ReturnType<typeof toFrame>, count: number, ref: P2[]): P2[] {
  const nv = m.positions.length / 3;
  const X = new Float64Array(nv), Y = new Float64Array(nv);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let v = 0; v < nv; v++) {
    const q = transformPoint(T, m.positions.subarray(3 * v, 3 * v + 3));
    X[v] = q[0]; Y[v] = q[1];
    x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]);
  }
  const cell = Math.max(0.2, Math.max(x1 - x0, y1 - y0) / 600);
  const W = Math.ceil((x1 - x0) / cell) + 5, H = Math.ceil((y1 - y0) / cell) + 5;
  const gx = (x: number) => (x - x0) / cell + 2, gy = (y: number) => (y - y0) / cell + 2;
  let grid = new Uint8Array(W * H);
  const I = m.indices;
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    const ax = gx(X[a]), ay = gy(Y[a]), bx = gx(X[b]), by = gy(Y[b]), cx = gx(X[c]), cy = gy(Y[c]);
    const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    for (let j = Math.floor(Math.min(ay, by, cy)); j <= Math.ceil(Math.max(ay, by, cy)); j++) {
      for (let i = Math.floor(Math.min(ax, bx, cx)); i <= Math.ceil(Math.max(ax, bx, cx)); i++) {
        const px = i + 0.5, py = j + 0.5;
        const u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / d;
        const w = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / d;
        if (Math.abs(d) < 1e-12 || (u >= -0.01 && w >= -0.01 && u + w <= 1.01)) grid[j * W + i] = 1;
      }
    }
  }
  const morph = (g: Uint8Array, on: number) => {
    const o = new Uint8Array(W * H);
    for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
      const k = j * W + i;
      const any = g[k] | g[k - 1] | g[k + 1] | g[k - W] | g[k + W];
      const all = g[k] & g[k - 1] & g[k + 1] & g[k - W] & g[k + W];
      o[k] = on ? any : all;
    }
    return o;
  };
  grid = morph(morph(grid, 1), 0); // close 1-cell gaps
  // fill enclosed empty areas: anything not reachable from the border is inside
  const outside = new Uint8Array(W * H);
  const stack = [0];
  outside[0] = 1;
  while (stack.length) {
    const k = stack.pop()!, i = k % W, j = (k / W) | 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const nk = nj * W + ni;
      if (!outside[nk] && !grid[nk]) { outside[nk] = 1; stack.push(nk); }
    }
  }
  // largest 4-connected piece of what is inside
  const comp = new Int32Array(W * H).fill(-1);
  let best = -1, bestSize = 0;
  for (let k0 = 0; k0 < W * H; k0++) {
    if (outside[k0] || comp[k0] >= 0) continue;
    let size = 0;
    const st = [k0];
    comp[k0] = k0;
    while (st.length) {
      const k = st.pop()!, i = k % W, j = (k / W) | 0;
      size++;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = (j + dj) * W + (i + di);
        if (!outside[nk] && comp[nk] < 0) { comp[nk] = k0; st.push(nk); }
      }
    }
    if (size > bestSize) { bestSize = size; best = k0; }
  }
  const inside = (i: number, j: number) => i >= 0 && j >= 0 && i < W && j < H && comp[j * W + i] === best;
  // border edges on the cell-corner lattice, inside kept on the left; corner id = j*(W+1)+i
  const next = new Map<number, number[]>();
  const add = (a: number, b: number) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
  const C = (i: number, j: number) => j * (W + 1) + i;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (!inside(i, j)) continue;
    if (!inside(i, j - 1)) add(C(i, j), C(i + 1, j));
    if (!inside(i + 1, j)) add(C(i + 1, j), C(i + 1, j + 1));
    if (!inside(i, j + 1)) add(C(i + 1, j + 1), C(i, j + 1));
    if (!inside(i - 1, j)) add(C(i, j + 1), C(i, j));
  }
  let longest: number[] = [];
  while (next.size) {
    const start = next.keys().next().value as number;
    const loop: number[] = [];
    let v = start;
    for (;;) {
      const outs = next.get(v);
      if (!outs) break;
      const w = outs.pop()!;
      if (!outs.length) next.delete(v);
      loop.push(v);
      v = w;
      if (v === start) break;
    }
    if (loop.length > longest.length) longest = loop;
  }
  let pts: P2[] = longest.map((c) => [(c % (W + 1) - 2) * cell + x0, (Math.floor(c / (W + 1)) - 2) * cell + y0]);
  if (Math.sign(area2(pts)) !== Math.sign(area2(ref))) pts.reverse();
  let s0 = 0, sd = Infinity;
  pts.forEach((p, i) => { const d = Math.hypot(p[0] - ref[0][0], p[1] - ref[0][1]); if (d < sd) { sd = d; s0 = i; } });
  pts = [...pts.slice(s0), ...pts.slice(0, s0)];
  return resample(pts, count).poly;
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
  // the outer edge first (longest), any remaining small holes after it
  const loops = boundaryLoops(cut).sort((a, b) => loopLengthMm(cut.positions, b) - loopLengthMm(cut.positions, a));
  if (!loops.length) throw new Error('모델 가장자리를 찾을 수 없습니다');
  const L = loops[0];
  const n = L.length;
  const T = toFrame(frame), F = fromFrame(frame);
  const floorZ = arch === 'lower' ? -heightMm : heightMm;
  const proj: P2[] = Array.from(L, (v) => {
    const q = transformPoint(T, cut.positions.subarray(3 * v, 3 * v + 3));
    return [q[0], q[1]] as P2;
  });
  // floor outline points every ~0.5 mm: fine enough for the shape, coarse enough that smoothing evens out scan raggedness
  // (length measured on a smoothed copy so a zigzag scan edge does not count as a long outline)
  let rough = proj;
  for (let it = 0; it < 20; it++) rough = laplace(rough, 0.5);
  const roughLen = rough.reduce((acc, p, i) => { const q = rough[(i + 1) % rough.length]; return acc + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
  const M = Math.min(4000, Math.max(64, Math.round(roughLen / 0.5)));
  const { poly: start, param } = resample(proj, M);
  let poly = start;
  let faces = triangulate(poly);
  for (let it = 0; it < 500 && !faces; it++) { poly = smooth(poly); faces = triangulate(poly); }
  if (!faces) {
    // the outline folds over itself (e.g. a tissue flap at the scan edge): use the footprint of the whole
    // model seen from above as the floor instead; it is always a simple outline
    poly = footprintOutline(cut, T, M, proj);
    faces = triangulate(poly);
    for (let it = 0; it < 20 && !faces; it++) { poly = smooth(poly); faces = triangulate(poly); }
  }
  if (!faces) throw new Error('바닥 외곽선이 꼬여서 베이스를 만들 수 없습니다. 다듬는 선을 수정해 주세요');

  // a few more smoothing passes so the wall below the rim is an even curve, not the scan's ragged edge
  for (let it = 0; it < 80; it++) {
    const cand = smooth(poly);
    if (!isSimplePolygon(cand)) break;
    poly = cand;
  }
  faces = triangulate(poly) ?? faces;

  // rim: a smooth band just below the ragged trim edge (its height follows the edge, smoothed); the wall
  // then drops straight from the rim to the floor
  const sgn = arch === 'lower' ? 1 : -1; // + = towards the teeth
  const zt = Array.from(L, (v) => transformPoint(T, cut.positions.subarray(3 * v, 3 * v + 3))[2] * sgn);
  const bin = new Float64Array(M).fill(Infinity);
  for (let i = 0; i < n; i++) { const b = Math.floor(param[i] * M) % M; bin[b] = Math.min(bin[b], zt[i]); }
  const w = Math.max(2, Math.round(M / 150));
  let zr = Array.from({ length: M }, (_, j) => {
    let mn = Infinity;
    for (let d = -w; d <= w; d++) mn = Math.min(mn, bin[(j + d + M) % M]);
    return mn;
  });
  for (let j = 0, last = Infinity; j < 2 * M; j++) { if (Number.isFinite(zr[j % M])) last = zr[j % M]; else zr[j % M] = last; } // fill gaps
  for (let it = 0; it < 30; it++) zr = zr.map((z, j) => 0.5 * z + 0.25 * (zr[(j + M - 1) % M] + zr[(j + 1) % M]));
  const floorS = floorZ * sgn;
  const rimZ = zr.map((z) => Math.max(z - 0.8, floorS + 0.5) * sgn);

  const nv = cut.positions.length / 3;
  const pos = Array.from(cut.positions);
  const idx = Array.from(cut.indices);
  poly.forEach((p, j) => pos.push(...transformPoint(F, [p[0], p[1], rimZ[j]])));
  for (const p of poly) pos.push(...transformPoint(F, [p[0], p[1], floorZ]));
  const top = (i: number) => L[i % n];
  const rim = (j: number) => nv + (j % M);
  const bot = (j: number) => nv + M + (j % M);
  const tTop = (i: number) => (i >= n ? 1 : param[i]);
  const tBot = (j: number) => (j >= M ? 1 : j / M);
  let i = 0, j = 0;
  while (i < n || j < M) {
    if (j >= M || (i < n && tTop(i + 1) <= tBot(j + 1))) { idx.push(top(i + 1), top(i), rim(j)); i++; }
    else { idx.push(top(i), rim(j), rim(j + 1)); j++; }
  }
  for (let k = 0; k < M; k++) idx.push(rim(k + 1), rim(k), bot(k), rim(k + 1), bot(k), bot(k + 1));
  const S = area2(poly);
  for (const [a, b, c] of faces) {
    const s = orient(poly[a], poly[b], poly[c]);
    if (Math.sign(s) === Math.sign(S)) idx.push(bot(c), bot(b), bot(a));
    else idx.push(bot(a), bot(b), bot(c));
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
