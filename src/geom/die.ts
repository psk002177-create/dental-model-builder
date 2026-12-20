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
  return area > 0 && (3 * Math.abs(vol)) / area >= 0.8;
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
