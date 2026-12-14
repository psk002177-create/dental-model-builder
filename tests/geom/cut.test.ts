import { expect, it } from 'vitest';
import { cutMesh } from '../../src/geom/cut';
import type { IndexedMesh } from '../../src/geom/mesh';

/** flat grid from -5..5 in x and y, 0.5mm cells */
function grid(): IndexedMesh {
  const n = 21, pos: number[] = [], idx: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.push(-5 + i * 0.5, -5 + j * 0.5, 0);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i; idx.push(a, a + 1, a + n + 1, a, a + n + 1, a + n);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
// world x,y in -5..5 → screen -1..1 (column-major)
const view = [0.2, 0, 0, 0, 0, 0.2, 0, 0, 0, 0, 0.2, 0, 0, 0, 0, 1];
const square: [number, number][] = [[-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]]; // world -1..1
const centroids = (m: IndexedMesh) => {
  const out: [number, number][] = [];
  for (let t = 0; t < m.indices.length / 3; t++) {
    let x = 0, y = 0;
    for (let k = 0; k < 3; k++) { x += m.positions[3 * m.indices[3 * t + k]] / 3; y += m.positions[3 * m.indices[3 * t + k] + 1] / 3; }
    out.push([x, y]);
  }
  return out;
};

it('removing inside the drawn outline takes those triangles away and keeps the rest', () => {
  const g = grid();
  const out = cutMesh(g, view, [0, 0, 0], square, 'remove')!;
  const c = centroids(out);
  expect(c.some(([x, y]) => Math.abs(x) < 0.9 && Math.abs(y) < 0.9)).toBe(false);
  expect(c.some(([x, y]) => Math.abs(x) > 3 && Math.abs(y) > 3)).toBe(true);
  expect(out.indices.length).toBeLessThan(g.indices.length);
});

it('keeping only the inside leaves just that part', () => {
  const out = cutMesh(grid(), view, [0, 0, 0], square, 'keep')!;
  const c = centroids(out);
  expect(c.length).toBeGreaterThan(10);
  expect(c.every(([x, y]) => Math.abs(x) < 1.1 && Math.abs(y) < 1.1)).toBe(true);
  // unused vertices are dropped
  expect(out.positions.length / 3).toBeLessThan(40);
});

it('the outline is taken where the mesh is shown (shifted in the view)', () => {
  const out = cutMesh(grid(), view, [3, 0, 0], square, 'keep')!;
  const c = centroids(out);
  expect(c.every(([x]) => x > -4.1 && x < -1.9)).toBe(true);
});

it('keeping nothing gives null', () => {
  const far: [number, number][] = [[0.9, 0.9], [0.95, 0.9], [0.95, 0.95]];
  expect(cutMesh(grid(), view, [0, 0, 0], far, 'keep')).toBeNull();
});
