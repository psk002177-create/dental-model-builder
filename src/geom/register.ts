import { SurfaceQuery } from './bvh';
import { symEigen, solve } from './linalg';
import { applyMat4, IDENTITY, mat4, mulMat4, transformPoint, type IndexedMesh, type Mat4, type Vec3 } from './mesh';

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function vertexAreas(m: IndexedMesh): Float64Array {
  const A = new Float64Array(m.positions.length / 3);
  const P = m.positions, I = m.indices;
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    const u: Vec3 = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]];
    const v: Vec3 = [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]];
    const ar = Math.hypot(...cross(u, v)) / 6;
    A[a] += ar; A[b] += ar; A[c] += ar;
  }
  return A;
}

/**
 * Whether lower is already in occlusion with upper.
 * minGap: smallest signed distance of lower vertices to the upper surface (negative = penetration).
 * overlapArea: lower surface area (mm²) lying behind the upper surface.
 * inOcclusion: closest approach between 1.5mm penetration and a 3mm gap. Overlap is reported, never corrected.
 */
export function occlusionStatus(upper: IndexedMesh, lower: IndexedMesh): { inOcclusion: boolean; minGap: number; overlapArea: number } {
  const q = new SurfaceQuery(upper);
  const areas = vertexAreas(lower);
  let minGap = Infinity, overlap = 0, near = 0;
  const P = lower.positions;
  for (let v = 0; v < P.length / 3; v++) {
    const p: Vec3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    const h = q.closest(p, 5);
    if (!h) continue;
    const signed = dot(sub(p, h.point), h.normal) < 0 ? -h.distance : h.distance;
    minGap = Math.min(minGap, signed);
    if (signed < 0) overlap += areas[v];
    if (signed < 2) near += areas[v];
  }
  void near;
  return { inOcclusion: minGap <= 3 && minGap >= -1.5, minGap, overlapArea: overlap };
}

/** Least-squares rigid transform mapping src → dst (Horn quaternion method). ≥3 points. */
export function kabsch(src: Vec3[], dst: Vec3[]): Mat4 {
  const n = src.length;
  const cs: Vec3 = [0, 0, 0], cd: Vec3 = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { cs[k] += src[i][k] / n; cd[k] += dst[i][k] / n; }
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const a = sub(src[i], cs), b = sub(dst[i], cd);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += a[r] * b[c];
  }
  const [[Sxx, Sxy, Sxz], [Syx, Syy, Syz], [Szx, Szy, Szz]] = S;
  const N = [
    [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
    [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
    [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
    [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
  ];
  const { values, vectors } = symEigen(N);
  let best = 0;
  for (let i = 1; i < 4; i++) if (values[i] > values[best]) best = i;
  const [w, x, y, z] = [0, 1, 2, 3].map((r) => vectors[r][best]);
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
  const t = [0, 1, 2].map((r) => cd[r] - (R[r][0] * cs[0] + R[r][1] * cs[1] + R[r][2] * cs[2]));
  return mat4([R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, t[0], t[1], t[2], 1]);
}

function rotationFromVector(w: Vec3, t: Vec3): Mat4 {
  const ang = Math.hypot(...w);
  if (ang < 1e-15) return mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1]);
  const [x, y, z] = w.map((v) => v / ang);
  const c = Math.cos(ang), s = Math.sin(ang), C = 1 - c;
  return mat4([
    c + x * x * C, y * x * C + z * s, z * x * C - y * s, 0,
    x * y * C - z * s, c + y * y * C, z * y * C + x * s, 0,
    x * z * C + y * s, y * z * C - x * s, c + z * z * C, 0,
    t[0], t[1], t[2], 1,
  ]);
}

/**
 * Point-to-plane ICP. Returns T such that applyMat4(moving, T) fits fixed.
 * Pairs farther than max(maxDist, 3×median distance) are rejected.
 */
export function icp(moving: IndexedMesh, fixed: IndexedMesh, init: Mat4 = IDENTITY,
  opts: { iters?: number; maxDist?: number; samples?: number } = {}): { T: Mat4; rms: number } {
  const iters = opts.iters ?? 50, maxDist = opts.maxDist ?? 1, nSamp = opts.samples ?? 5000;
  const q = new SurfaceQuery(fixed);
  const nv = moving.positions.length / 3;
  const stride = Math.max(1, Math.floor(nv / nSamp));
  const samples: Vec3[] = [];
  for (let v = 0; v < nv; v += stride) samples.push([moving.positions[3 * v], moving.positions[3 * v + 1], moving.positions[3 * v + 2]]);
  let T = init;
  let rms = Infinity;
  for (let it = 0; it < iters; it++) {
    const pairs: { p: Vec3; q: Vec3; n: Vec3; d: number }[] = [];
    for (const s of samples) {
      const p = transformPoint(T, s);
      const h = q.closest(p);
      if (h) pairs.push({ p, q: h.point, n: h.normal, d: h.distance });
    }
    const ds = pairs.map((x) => x.d).sort((a, b) => a - b);
    const thr = Math.max(maxDist, 3 * ds[Math.floor(ds.length / 2)]);
    const AtA = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const Atb = new Array(6).fill(0);
    let sq = 0, cnt = 0;
    for (const { p, q: qq, n, d } of pairs) {
      if (d > thr) continue;
      const row = [...cross(p, n), ...n];
      const b = dot(sub(qq, p), n);
      for (let i = 0; i < 6; i++) { Atb[i] += row[i] * b; for (let j = 0; j < 6; j++) AtA[i][j] += row[i] * row[j]; }
      sq += d * d; cnt++;
    }
    rms = Math.sqrt(sq / Math.max(1, cnt));
    for (let i = 0; i < 6; i++) AtA[i][i] += 1e-9;
    const x = solve(AtA, Atb);
    T = mulMat4(rotationFromVector([x[0], x[1], x[2]], [x[3], x[4], x[5]]), T);
    if (Math.hypot(...x) < 1e-9) break;
  }
  return { T, rms };
}

/**
 * Two-stage alignment with a bite scan. Stage 1 moves the bite onto the upper arch (3 picked pairs → Kabsch → ICP).
 * Stage 2 moves the lower arch onto the aligned bite (3 picked pairs → Kabsch → ICP). The upper arch never moves.
 */
export function alignWithBite(lower: IndexedMesh, bite: IndexedMesh,
  picks: { upper: Vec3[]; biteForUpper: Vec3[]; lower: Vec3[]; biteForLower: Vec3[] }, upper: IndexedMesh,
): { bite: IndexedMesh; lower: IndexedMesh; rms: number } {
  const r1 = icp(bite, upper, kabsch(picks.biteForUpper, picks.upper), { maxDist: 0.5 });
  const biteAligned = applyMat4(bite, r1.T);
  const biteLowerPicks = picks.biteForLower.map((p) => transformPoint(r1.T, p));
  const r2 = icp(lower, biteAligned, kabsch(picks.lower, biteLowerPicks), { maxDist: 0.5 });
  return { bite: biteAligned, lower: applyMat4(lower, r2.T), rms: Math.max(r1.rms, r2.rms) };
}
