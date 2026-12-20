import { SurfaceQuery } from './bvh';
import { bbox, boundaryLoops, fillHoles, loopLengthMm, type Arch, type IndexedMesh } from './mesh';

/** A separately scanned die / prep: a closed piece about the size of a tooth (an arch scan is open and large). */
export function looksLikeDie(m: IndexedMesh): boolean {
  const b = bbox(m);
  const diag = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  return diag > 3 && diag < 45 && boundaryLoops(m).length === 0 && bulky(m);
}

/**
 * A die is a solid lump; a scrap of scan surface (a gum flap floating off the model) is a thin sheet.
 * Mean thickness 3·volume / area: about the radius for a round piece (~2.5mm for an abutment), near 0 for a sheet.
 */
export function bulky(m: IndexedMesh): boolean {
  const P = m.positions, I = m.indices;
  let vol = 0, area = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    area += Math.hypot(nx, ny, nz) / 2;
    vol += (P[a] * nx + P[a + 1] * ny + P[a + 2] * nz) / 6;
  }
  if (area > 0 && (3 * Math.abs(vol)) / area >= 0.8) return true;
  // the volume can't be trusted when the triangles are not wound consistently: fall back on the shape's
  // thinnest direction (a sheet is under ~2mm thick that way, a tooth or abutment 3mm or more)
  return thinnest(P) >= 3;
}

/** Extent of the points along their direction of least spread (smallest principal axis). */
function thinnest(P: Float32Array): number {
  const n = P.length / 3;
  if (!n) return 0;
  let mx = 0, my = 0, mz = 0;
  for (let i = 0; i < P.length; i += 3) { mx += P[i]; my += P[i + 1]; mz += P[i + 2]; }
  mx /= n; my /= n; mz /= n;
  const C = [0, 0, 0, 0, 0, 0]; // xx xy xz yy yz zz
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i] - mx, y = P[i + 1] - my, z = P[i + 2] - mz;
    C[0] += x * x; C[1] += x * y; C[2] += x * z; C[3] += y * y; C[4] += y * z; C[5] += z * z;
  }
  // smallest eigenvector by inverse power iteration on (C + eps I)
  const M = [[C[0], C[1], C[2]], [C[1], C[3], C[4]], [C[2], C[4], C[5]]].map((r, i) => r.map((v, j) => v / n + (i === j ? 1e-9 : 0)));
  const det = (a: number[][]) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const D = det(M);
  const inv = [0, 1, 2].map((i) => [0, 1, 2].map((j) => {
    const r = [0, 1, 2].filter((k) => k !== j), c = [0, 1, 2].filter((k) => k !== i);
    const m2 = M[r[0]][c[0]] * M[r[1]][c[1]] - M[r[0]][c[1]] * M[r[1]][c[0]];
    return (((i + j) % 2 ? -1 : 1) * m2) / D;
  }));
  let v = [0.577, 0.577, 0.577];
  for (let it = 0; it < 30; it++) {
    const w = [0, 1, 2].map((i) => inv[i][0] * v[0] + inv[i][1] * v[1] + inv[i][2] * v[2]);
    const l = Math.hypot(w[0], w[1], w[2]) || 1;
    v = w.map((x) => x / l);
  }
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < P.length; i += 3) { const d = P[i] * v[0] + P[i + 1] * v[1] + P[i + 2] * v[2]; lo = Math.min(lo, d); hi = Math.max(hi, d); }
  return hi - lo;
}

/**
 * An abutment exported as an open piece (screw hole and bottom left open): tooth-sized, with only short open
 * edges. Returns it closed (each opening capped) so it can be used as a die, or null when it isn't one.
 */
export function closeOpenDie(m: IndexedMesh): IndexedMesh | null {
  const b = bbox(m);
  const diag = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  if (diag <= 3 || diag >= 30) return null;
  const loops = boundaryLoops(m);
  if (!loops.length || loops.length > 4) return null;
  // every opening must be small next to the piece (an arch scan's edge runs all round it)
  if (loops.some((l) => loopLengthMm(m.positions, l) > 2.5 * diag)) return null;
  const closed = fillHoles(m, { all: true }).mesh;
  return boundaryLoops(closed).length === 0 && bulky(closed) ? closed : null;
}

/** Which arch the die sits on: the one its surface lies closest to (median distance). */
export function attachArch(die: IndexedMesh, upper: IndexedMesh | null, lower: IndexedMesh | null): Arch | null {
  const nv = die.positions.length / 3;
  const step = Math.max(1, Math.floor(nv / 400));
  const median = (m: IndexedMesh) => {
    const q = new SurfaceQuery(m);
    const ds: number[] = [];
    for (let v = 0; v < nv; v += step) ds.push(q.closest(die.positions.subarray(3 * v, 3 * v + 3), 100)?.distance ?? Infinity);
    ds.sort((a, b) => a - b);
    return ds[ds.length >> 1];
  };
  const du = upper ? median(upper) : Infinity, dl = lower ? median(lower) : Infinity;
  if (!Number.isFinite(du) && !Number.isFinite(dl)) return null;
  return du <= dl ? 'upper' : 'lower';
}
