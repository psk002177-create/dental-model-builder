import { boundaryLoops, type IndexedMesh } from '../../src/geom/mesh';
import { geodesicFromBoundary } from '../../src/geom/trim';

export /** a margin-like closed loop: the edge of the patch within r mm of the point farthest from the scan edge */
function marginLoop(m: IndexedMesh, r = 2) {
  const g = geodesicFromBoundary(m);
  let c = 0;
  for (let v = 0; v < g.length; v++) if (g[v] > g[c]) c = v;
  const P = m.positions;
  const dc = (v: number) => Math.hypot(P[3 * v] - P[3 * c], P[3 * v + 1] - P[3 * c + 1], P[3 * v + 2] - P[3 * c + 2]);
  const inside: number[] = [];
  for (let t = 0; t < m.indices.length / 3; t++) {
    const tri = [m.indices[3 * t], m.indices[3 * t + 1], m.indices[3 * t + 2]];
    if (tri.every((v) => dc(v) < r)) inside.push(...tri);
  }
  const loop = boundaryLoops({ positions: P, indices: Uint32Array.from(inside) })[0];
  return { loop, dc };
}

