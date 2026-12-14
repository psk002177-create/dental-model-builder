import { compact, splitComponents, type IndexedMesh, type Vec3 } from './mesh';

/**
 * Cut a mesh with an outline drawn on the screen: the outline goes straight through the model along the view.
 * `view` is the camera's view-projection matrix (column-major, 16 numbers), `shift` where the mesh is shown
 * relative to where it is (view-only layout), `outline` the drawn polygon in screen coordinates (-1..1).
 * 'remove' takes away the triangles inside it, 'keep' keeps only those. Loose crumbs left over (under 2% of
 * the largest piece) are dropped. Returns null when nothing is left.
 */
export function cutMesh(m: IndexedMesh, view: ArrayLike<number>, shift: Vec3, outline: [number, number][], mode: 'remove' | 'keep'): IndexedMesh | null {
  if (outline.length < 3) return m;
  const P = m.positions, I = m.indices, V = view;
  const tris: number[] = [];
  for (let t = 0; t < I.length / 3; t++) {
    let x = shift[0], y = shift[1], z = shift[2];
    for (let k = 0; k < 3; k++) { const v = I[3 * t + k]; x += P[3 * v] / 3; y += P[3 * v + 1] / 3; z += P[3 * v + 2] / 3; }
    const w = V[3] * x + V[7] * y + V[11] * z + V[15];
    const sx = (V[0] * x + V[4] * y + V[8] * z + V[12]) / w;
    const sy = (V[1] * x + V[5] * y + V[9] * z + V[13]) / w;
    const inside = w > 0 && inPolygon(sx, sy, outline);
    if (inside === (mode === 'keep')) tris.push(I[3 * t], I[3 * t + 1], I[3 * t + 2]);
  }
  if (!tris.length) return null;
  const parts = splitComponents(compact(P, tris));
  const big = parts.filter((p) => p.indices.length >= 0.02 * parts[0].indices.length);
  if (big.length === 1) return big[0];
  const nv = big.reduce((a, p) => a + p.positions.length, 0), ni = big.reduce((a, p) => a + p.indices.length, 0);
  const pos = new Float32Array(nv), idx = new Uint32Array(ni);
  let pv = 0, pi = 0;
  for (const p of big) {
    pos.set(p.positions, pv);
    for (let i = 0; i < p.indices.length; i++) idx[pi + i] = p.indices[i] + pv / 3;
    pv += p.positions.length; pi += p.indices.length;
  }
  return { positions: pos, indices: idx };
}

function inPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
