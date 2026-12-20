import { SurfaceQuery } from './bvh';
import { bbox, boundaryLoops, fillHoles, loopLengthMm, type Arch, type IndexedMesh } from './mesh';

/** A separately scanned die / prep: a closed piece about the size of a tooth (an arch scan is open and large). */
export function looksLikeDie(m: IndexedMesh): boolean {
  const b = bbox(m);
  const diag = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  return diag > 3 && diag < 45 && boundaryLoops(m).length === 0;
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
  return boundaryLoops(closed).length === 0 ? closed : null;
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
