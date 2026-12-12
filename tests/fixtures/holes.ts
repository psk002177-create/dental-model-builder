import { type IndexedMesh } from '../../src/geom/mesh';
import { geodesicFromBoundary } from '../../src/geom/trim';

/** remove the triangles within r mm of the vertex farthest from the edge → an inner hole like a scan gap */
export function punchHole(m: IndexedMesh, r = 1.5): IndexedMesh {
  const P = m.positions, I = m.indices;
  const g = geodesicFromBoundary(m);
  let top = 0;
  for (let v = 0; v < g.length; v++) if (g[v] > g[top]) top = v;
  const c = [P[3 * top], P[3 * top + 1], P[3 * top + 2]];
  const keep: number[] = [];
  for (let t = 0; t < I.length / 3; t++) {
    const near = [0, 1, 2].some((k) => { const v = I[3 * t + k]; return Math.hypot(P[3 * v] - c[0], P[3 * v + 1] - c[1], P[3 * v + 2] - c[2]) < r; });
    if (!near) keep.push(I[3 * t], I[3 * t + 1], I[3 * t + 2]);
  }
  return { positions: P, indices: Uint32Array.from(keep) };
}

