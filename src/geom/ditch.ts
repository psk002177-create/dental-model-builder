import { flipWinding, signedVolume, vertexAdjacency, type IndexedMesh, type Vec3 } from './mesh';
import { dijkstra } from './trim';
import { symEigen } from './linalg';

/**
 * widthMm: groove width beside the margin; depthMm: groove depth below the margin;
 * marginDepthMm (dies only): how far below the detected gum line the margin sits (subgingival margin).
 */
export interface DitchParams { widthMm: number; depthMm: number; marginDepthMm?: number }
export const DEFAULT_DITCH: DitchParams = { widthMm: 1.0, depthMm: 1.0, marginDepthMm: 0 };

/**
 * Ditch below a margin: the surface on the gum side of the closed margin loop, within widthMm of it
 * (along the surface), is pushed into the model by depthMm, easing back to the original surface at
 * widthMm. The margin itself and the prep side stay exactly as scanned. Topology is unchanged.
 * The prep side is the smaller of the two parts the loop splits the mesh into.
 */
export function ditchBelowMargin(m: IndexedMesh, loop: Uint32Array, p: DitchParams = DEFAULT_DITCH): IndexedMesh {
  const P = m.positions, I = m.indices, nv = P.length / 3, nt = I.length / 3;
  const onLoop = new Uint8Array(nv);
  for (const v of loop) onLoop[v] = 1;
  const key = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  const wall = new Set<number>();
  for (let i = 0; i < loop.length; i++) wall.add(key(loop[i], loop[(i + 1) % loop.length]));
  // split triangles into the two sides of the loop
  const edgeTris = new Map<number, number[]>();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const kk = key(I[3 * t + k], I[3 * t + (k + 1) % 3]);
    const l = edgeTris.get(kk); if (l) l.push(t); else edgeTris.set(kk, [t]);
  }
  const region = new Int32Array(nt).fill(-1);
  const sizes: number[] = [];
  for (let s0 = 0; s0 < nt; s0++) {
    if (region[s0] >= 0) continue;
    const id = sizes.length; let size = 0;
    region[s0] = id;
    const st = [s0];
    while (st.length) {
      const t = st.pop()!; size++;
      for (let k = 0; k < 3; k++) {
        const kk = key(I[3 * t + k], I[3 * t + (k + 1) % 3]);
        if (wall.has(kk)) continue;
        for (const u of edgeTris.get(kk)!) if (region[u] < 0) { region[u] = id; st.push(u); }
      }
    }
    sizes.push(size);
  }
  // prep side = the smallest region touching the loop; everything else is gum side
  const touching = new Set<number>();
  for (let t = 0; t < nt; t++) if (onLoop[I[3 * t]] || onLoop[I[3 * t + 1]] || onLoop[I[3 * t + 2]]) touching.add(region[t]);
  if (touching.size < 2) throw new Error('마진선이 닫혀 있지 않습니다. 지대치 둘레를 한 바퀴 그려주세요');
  const prep = [...touching].sort((a, b) => sizes[a] - sizes[b])[0];
  const prepVert = new Uint8Array(nv);
  for (let t = 0; t < nt; t++) if (region[t] === prep) for (let k = 0; k < 3; k++) prepVert[I[3 * t + k]] = 1;

  // distance from the margin, walking only over the gum side
  const adj = vertexAdjacency(m).map((ns, v) => (prepVert[v] && !onLoop[v] ? new Uint32Array(0) : ns.filter((u) => !prepVert[u] || onLoop[u])));
  const { d } = dijkstra(m, adj, Array.from(loop));

  // area-weighted vertex normals
  const N = new Float64Array(3 * nv);
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const o of [a, b, c]) { N[o] += nx; N[o + 1] += ny; N[o + 2] += nz; }
  }
  const W = p.widthMm, D = p.depthMm;
  const band: number[] = [];
  for (let v = 0; v < nv; v++) if (!prepVert[v] && !onLoop[v] && d[v] < W) band.push(v);
  // which way is "into the model": outward normals on the gum point away from the prep
  const c = [0, 0, 0];
  for (const v of loop) for (let k = 0; k < 3; k++) c[k] += P[3 * v + k] / loop.length;
  let dir = 0;
  for (const v of band) dir += N[3 * v] * (P[3 * v] - c[0]) + N[3 * v + 1] * (P[3 * v + 1] - c[1]) + N[3 * v + 2] * (P[3 * v + 2] - c[2]);
  const inward = dir >= 0 ? -1 : 1;
  const out = Float32Array.from(P);
  for (const v of band) {
    const t = d[v] / W;
    const f = t <= 0.6 ? 1 : 0.5 * (1 + Math.cos(Math.PI * (t - 0.6) / 0.4));
    const l = Math.hypot(N[3 * v], N[3 * v + 1], N[3 * v + 2]) || 1;
    for (let k = 0; k < 3; k++) out[3 * v + k] += inward * D * f * N[3 * v + k] / l;
  }
  return { positions: out, indices: I };
}

export interface DieProfile {
  K: number; z: Vec3; U: Vec3; V: Vec3; cx: number; cy: number;
  /** where the ditch starts per direction (along z): the abutment's margin when the gum hides it, else the gum line */
  g: Float64Array;
  /** gum height around the die per direction */
  gum: Float64Array;
  /** die outline radius at g per direction */
  rIn: Float64Array;
  /** die vertices per direction: radius and height */
  at: { r: number; h: number }[][];
  /** point at radius r, direction bin k (centre of bin), height h */
  point(r: number, k: number, h: number): Vec3;
}

/**
 * How a separately scanned die / abutment sits in the gum: its long axis (turned toward `up`, the teeth side),
 * and in 48 directions around it the gum height just outside it and the die's outline at that height.
 * Returns null when no gum is found around the die.
 */
export function dieProfile(die: IndexedMesh, scan: IndexedMesh, up: Vec3, widthMm = 1): DieProfile | null {
  const K = 48;
  const z = dieAxis(die, norm3(up));
  const a: Vec3 = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const U = norm3(cross3(a, z)), V = cross3(z, U);
  const D = die.positions, nd = D.length / 3;
  let cx = 0, cy = 0;
  let hMin = Infinity, hMax = -Infinity;
  for (let v = 0; v < nd; v++) {
    const q = [D[3 * v], D[3 * v + 1], D[3 * v + 2]] as Vec3;
    cx += dot3(q, U) / nd; cy += dot3(q, V) / nd;
    const h = dot3(q, z); hMin = Math.min(hMin, h); hMax = Math.max(hMax, h);
  }
  const polar = (q: Vec3) => {
    const x = dot3(q, U) - cx, y = dot3(q, V) - cy;
    return { r: Math.hypot(x, y), k: ((Math.floor(((Math.atan2(y, x) + Math.PI) / (2 * Math.PI)) * K) % K) + K) % K, h: dot3(q, z) };
  };
  const dieR = new Float64Array(K);
  const at: { r: number; h: number }[][] = Array.from({ length: K }, () => []);
  for (let v = 0; v < nd; v++) {
    const t = polar([D[3 * v], D[3 * v + 1], D[3 * v + 2]]);
    dieR[t.k] = Math.max(dieR[t.k], t.r);
    at[t.k].push(t);
  }
  const rAll = Math.max(...dieR);
  for (let k = 0; k < K; k++) if (!dieR[k]) dieR[k] = rAll;
  // gum height per direction: high end (90th percentile) of the scan just outside the die
  const S = scan.positions, gumH: number[][] = Array.from({ length: K }, () => []);
  for (let v = 0; v < S.length / 3; v++) {
    const t = polar([S[3 * v], S[3 * v + 1], S[3 * v + 2]]);
    if (t.h < hMin || t.h > hMax) continue;
    if (t.r > dieR[t.k] + 0.05 && t.r < dieR[t.k] + widthMm + 1) gumH[t.k].push(t.h);
  }
  const g = new Float64Array(K).fill(NaN);
  for (let k = 0; k < K; k++) if (gumH[k].length) { const l = gumH[k].sort((x, y) => x - y); g[k] = l[Math.floor(0.9 * (l.length - 1))]; }
  if (g.every((x) => Number.isNaN(x))) return null;
  for (let k = 0; k < K; k++) if (Number.isNaN(g[k])) {
    let i = 1; while (Number.isNaN(g[(k + i) % K]) && Number.isNaN(g[(k - i + K) % K])) i++;
    const r1 = g[(k + i) % K], r2 = g[(k - i + K) % K];
    g[k] = Number.isNaN(r1) ? r2 : Number.isNaN(r2) ? r1 : (r1 + r2) / 2;
  }
  // a neighbouring tooth close to the die reads as very high "gum": cap it so the ditch does not climb up it
  const med = Array.from(g).sort((x, y) => x - y)[Math.floor(K / 2)];
  for (let k = 0; k < K; k++) g[k] = Math.min(g[k], med + 1);
  smoothRing(g);
  const gum = Float64Array.from(g);
  // An abutment's margin is its widest edge, with a narrower core above it. When the gum hides that edge
  // (sits above it), the ditch starts at the margin instead of the gum line.
  const found = new Uint8Array(K);
  for (let k = 0; k < K; k++) {
    let best: { r: number; h: number } | null = null;
    for (const t of at[k]) if (t.h > gum[k] - 4 && t.h < gum[k] + 0.5 && (!best || t.r > best.r + 1e-3 || (t.r > best.r - 1e-3 && t.h > best.h))) best = t;
    if (!best) continue;
    let above = 0;
    for (const t of at[k]) if (t.h > best.h + 0.8 && t.h < best.h + 1.5) above = Math.max(above, t.r);
    if (above && best.r - above >= 0.2 && best.h < gum[k]) { g[k] = best.h; found[k] = 1; }
  }
  // only trust it when most directions agree; otherwise keep the gum line all round
  if (found.reduce((a, x) => a + x, 0) < K / 2) g.set(gum);
  else smoothRing(g);
  // die outline at that height (falls back to its widest)
  const rIn = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    let r = 0;
    for (const t of at[k]) if (Math.abs(t.h - g[k]) < 0.5) r = Math.max(r, t.r);
    rIn[k] = r || dieR[k];
  }
  smoothRing(rIn);
  const point = (r: number, k: number, h: number): Vec3 => {
    const th = ((k + 0.5) / K) * 2 * Math.PI - Math.PI;
    const x = cx + r * Math.cos(th), y = cy + r * Math.sin(th);
    return [0, 1, 2].map((j) => x * U[j] + y * V[j] + h * z[j]) as Vec3;
  };
  return { K, z, U, V, cx, cy, g, gum, rIn, at, point };
}

/**
 * Ditch around a separately scanned die / abutment: a closed ring-shaped cutter that, subtracted from the solid
 * model (before hollowing), lowers the gum in a band widthMm wide around the die to depthMm below where the die
 * meets the gum. Returns null when no gum is found around the die.
 */
export function dieDitchCutter(die: IndexedMesh, scan: IndexedMesh, up: Vec3, p: DitchParams = DEFAULT_DITCH, forView = false): IndexedMesh | null {
  const f = dieProfile(die, scan, up, p.widthMm);
  if (!f) return null;
  const { K, g } = f;
  const bot = Array.from(g, (x) => x - (p.marginDepthMm ?? 0) - p.depthMm);
  const top = Array.from(g, (x, k) => Math.max(x, f.gum[k]) + (forView ? 0.2 : 1.5));
  const ro = Array.from(f.rIn, (r) => r + p.widthMm);
  // When the die reaches below the groove floor it is put back whole afterwards, so cut everything inside the
  // groove's outer edge: model material hugging the die under its margin (a lip) would otherwise hide the margin.
  // A die that stops above the floor keeps a ring cutter, so the model still holds it.
  let dieLow = Infinity;
  for (const bin of f.at) for (const t of bin) dieLow = Math.min(dieLow, t.h);
  if (!forView && dieLow < Math.min(...bot) - 0.3) return solidAround(f, ro, bot, top);
  const rIn = Array.from(f.rIn, (r) => Math.max(0.1, r - 0.1));
  const pos = new Float32Array(K * 4 * 3);
  const put = (i: number, r: number, k: number, h: number) => pos.set(f.point(r, k, h), 3 * i);
  for (let k = 0; k < K; k++) {
    put(4 * k, rIn[k], k, bot[k]); put(4 * k + 1, ro[k], k, bot[k]); put(4 * k + 2, rIn[k], k, top[k]); put(4 * k + 3, ro[k], k, top[k]);
  }
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
  for (let k = 0; k < K; k++) {
    const i = 4 * k, j = 4 * ((k + 1) % K);
    quad(i, j, j + 1, i + 1);         // bottom
    quad(i + 2, i + 3, j + 3, j + 2); // top
    quad(i + 1, j + 1, j + 3, i + 3); // outer
    quad(i, i + 2, j + 2, j);         // inner
  }
  return outward({ positions: pos, indices: Uint32Array.from(idx) });
}

/** A closed solid around the die axis: per direction radius r[k], from height bot[k] up to top[k]. */
function solidAround(f: DieProfile, r: number[], bot: number[], top: number[]): IndexedMesh {
  const K = f.K, pos = new Float32Array((2 * K + 2) * 3);
  for (let k = 0; k < K; k++) { pos.set(f.point(r[k], k, bot[k]), 3 * k); pos.set(f.point(r[k], k, top[k]), 3 * (K + k)); }
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  pos.set(f.point(0, 0, mean(bot)), 3 * 2 * K); pos.set(f.point(0, 0, mean(top)), 3 * (2 * K + 1));
  const idx: number[] = [], cb = 2 * K, ct = 2 * K + 1;
  for (let k = 0; k < K; k++) {
    const j = (k + 1) % K;
    idx.push(cb, j, k, ct, K + k, K + j, k, j, K + j, k, K + j, K + k);
  }
  return outward({ positions: pos, indices: Uint32Array.from(idx) });
}

/**
 * A solid around a die axis: per direction k a bottom radius rb[k] at height hb and a top radius rt[k] at ht
 * (heights along the die axis). Closed, outward-facing.
 */
export function axialPrism(f: DieProfile, rb: ArrayLike<number>, hb: number, rt: ArrayLike<number>, ht: number): IndexedMesh {
  const K = f.K, pos = new Float32Array((2 * K + 2) * 3);
  for (let k = 0; k < K; k++) { pos.set(f.point(rb[k], k, hb), 3 * k); pos.set(f.point(rt[k], k, ht), 3 * (K + k)); }
  pos.set(f.point(0, 0, hb), 3 * 2 * K); pos.set(f.point(0, 0, ht), 3 * (2 * K + 1));
  const idx: number[] = [], cb = 2 * K, ct = 2 * K + 1;
  for (let k = 0; k < K; k++) {
    const j = (k + 1) % K;
    idx.push(cb, j, k);                      // bottom cap
    idx.push(ct, K + k, K + j);              // top cap
    idx.push(k, j, K + j, k, K + j, K + k);  // side
  }
  return outward({ positions: pos, indices: Uint32Array.from(idx) });
}

const outward = (m: IndexedMesh) => (signedVolume(m) < 0 ? flipWinding(m) : m);

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/** The die's long axis (largest spread of its vertices), turned to point the same way as `up`. */
function dieAxis(die: IndexedMesh, up: Vec3): Vec3 {
  const D = die.positions, n = D.length / 3;
  const c = [0, 0, 0];
  for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) c[k] += D[3 * v + k] / n;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let v = 0; v < n; v++) for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) C[r][q] += (D[3 * v + r] - c[r]) * (D[3 * v + q] - c[q]);
  const { values, vectors } = symEigen(C);
  const i = [0, 1, 2].sort((x, y) => values[y] - values[x])[0];
  let ax: Vec3 = norm3([vectors[0][i], vectors[1][i], vectors[2][i]]);
  if (dot3(ax, up) < 0) ax = [-ax[0], -ax[1], -ax[2]];
  // a squat die (wider than tall) has no clear long axis: keep `up`
  return dot3(ax, up) > 0.7 ? ax : up;
}

/** Circular moving average over 5 neighbours (keeps the ring outline smooth). */
function smoothRing(a: Float64Array) {
  const K = a.length, src = Float64Array.from(a);
  for (let k = 0; k < K; k++) { let t = 0; for (let j = -2; j <= 2; j++) t += src[(k + j + K) % K]; a[k] = t / 5; }
}
