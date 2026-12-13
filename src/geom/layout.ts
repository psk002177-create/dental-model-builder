import { bbox, type IndexedMesh, type Vec3 } from './mesh';

/** Build plate (mm). Elegoo Saturn 3 Ultra: 218.88 × 122.88 × 260. */
export interface Plate { w: number; d: number; h: number }
export const SATURN3_ULTRA: Plate = { w: 218.88, d: 122.88, h: 260 };

const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Turn a piece for printing: `up` (floor → teeth, or the die's axis) becomes +Z and `front` (if given) +Y;
 * then it is set down on the plate (lowest point at Z = 0) and centred on X/Y.
 */
export function printPose(m: IndexedMesh, up: Vec3, front?: Vec3): IndexedMesh {
  const Z = norm(up);
  let f = front ?? (Math.abs(Z[0]) < 0.9 ? [1, 0, 0] as Vec3 : [0, 1, 0] as Vec3);
  f = norm([f[0] - dot(f, Z) * Z[0], f[1] - dot(f, Z) * Z[1], f[2] - dot(f, Z) * Z[2]]);
  const Y = f, X = cross(Y, Z);
  const P = m.positions, out = new Float32Array(P.length);
  for (let v = 0; v < P.length / 3; v++) {
    const q: Vec3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    out[3 * v] = dot(q, X); out[3 * v + 1] = dot(q, Y); out[3 * v + 2] = dot(q, Z);
  }
  const r = { positions: out, indices: m.indices };
  const b = bbox(r);
  return shift(r, [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]]);
}

function shift(m: IndexedMesh, d: Vec3): IndexedMesh {
  const out = Float32Array.from(m.positions);
  for (let v = 0; v < out.length / 3; v++) for (let k = 0; k < 3; k++) out[3 * v + k] += d[k];
  return { positions: out, indices: m.indices };
}

/**
 * Lay posed pieces out on the plate in rows (largest first), `gap` mm apart, the whole layout centred.
 * Returns everything as one mesh and whether it fits on the plate.
 */
export function layoutPlate(items: IndexedMesh[], plate: Plate, gap = 5): { mesh: IndexedMesh; fits: boolean } {
  const boxes = items.map((m, i) => ({ m, i, b: bbox(m) }));
  boxes.sort((a, b) => (b.b.max[1] - b.b.min[1]) - (a.b.max[1] - a.b.min[1]));
  const placed: IndexedMesh[] = [];
  let x = 0, y = 0, rowD = 0, maxW = 0;
  for (const { m, b } of boxes) {
    const w = b.max[0] - b.min[0], d = b.max[1] - b.min[1];
    if (x > 0 && x + w > plate.w) { y += rowD + gap; x = 0; rowD = 0; }
    placed.push(shift(m, [x - b.min[0], y - b.min[1], -b.min[2]]));
    x += w + gap; rowD = Math.max(rowD, d); maxW = Math.max(maxW, x - gap);
  }
  const totalD = y + rowD;
  let mesh = merge(placed);
  const bb = bbox(mesh);
  mesh = shift(mesh, [-(bb.min[0] + bb.max[0]) / 2, -(bb.min[1] + bb.max[1]) / 2, 0]);
  let hMax = 0;
  for (const { b } of boxes) hMax = Math.max(hMax, b.max[2] - b.min[2]);
  return { mesh, fits: maxW <= plate.w && totalD <= plate.d && hMax <= plate.h };
}

function merge(parts: IndexedMesh[]): IndexedMesh {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.positions.length; ni += p.indices.length; }
  const pos = new Float32Array(nv), idx = new Uint32Array(ni);
  let o = 0, oi = 0;
  for (const p of parts) {
    pos.set(p.positions, o);
    for (let k = 0; k < p.indices.length; k++) idx[oi + k] = p.indices[k] + o / 3;
    o += p.positions.length; oi += p.indices.length;
  }
  return { positions: pos, indices: idx };
}
