import { describe, expect, it } from 'vitest';
import { boundaryLoops, cleanMesh, triCount, vertexAdjacency, type IndexedMesh } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';
import { autoTrimLine } from '../../src/geom/trim';

function withJunk(m: IndexedMesh): IndexedMesh {
  const nv = m.positions.length / 3;
  // duplicate vertex 0 and reroute first triangle to it; add 3 detached triangles far away
  const extraPos = [m.positions[0], m.positions[1], m.positions[2]];
  for (let k = 0; k < 3; k++) extraPos.push(100 + k, 100, 100, 101 + k, 100, 100, 100 + k, 101, 100);
  const positions = new Float32Array([...m.positions, ...extraPos]);
  const idx = Array.from(m.indices);
  const dupe = nv;
  const t0 = idx.indexOf(0);
  idx[t0] = dupe;
  for (let k = 0; k < 3; k++) idx.push(nv + 1 + 3 * k, nv + 2 + 3 * k, nv + 3 + 3 * k);
  idx.push(5, 5, 6); // degenerate
  return { positions, indices: new Uint32Array(idx) };
}

describe('mesh utils', () => {
  it('cleans islands and duplicate verts', () => {
    const m = synthArch({ arch: 'lower' });
    const c = cleanMesh(withJunk(m));
    expect(triCount(c)).toBe(triCount(m));
    expect(boundaryLoops(c).length).toBe(1);
  });

  it('boundary loop of open arch', () => {
    const m = synthArch({ arch: 'lower' });
    const loops = boundaryLoops(m);
    expect(loops.length).toBe(1);
    const L = loops[0];
    const adj = vertexAdjacency(m);
    for (let i = 0; i < L.length; i++) expect(adj[L[i]]).toContain(L[(i + 1) % L.length]);
  });
});

it('boundary loops: two pieces touching at one corner (bow-tie) still give both loops', () => {
  // two triangles sharing only vertex 0
  const m = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0, 0, 0, -1, 0]), indices: new Uint32Array([0, 1, 2, 0, 3, 4]) };
  const loops = boundaryLoops(m);
  expect(loops.length).toBe(2);
  expect(loops.every((l) => l.length === 3)).toBe(true);
});

it('auto trim line works on a strip whose edge touches itself at a corner', () => {
  // a 6x3 grid with one corner-touching notch: removing two diagonal cells leaves a bow-tie on the edge
  const n = 7, pos: number[] = [], idx: number[] = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < n; i++) pos.push(i * 2, j * 2, 0);
  for (let j = 0; j < 3; j++) for (let i = 0; i < n - 1; i++) {
    if (j === 0 && i === 2) continue; // notch cells meeting at one corner with the cell above-right removed
    if (j === 1 && i === 3) continue;
    const a = j * n + i; idx.push(a, a + 1, a + n + 1, a, a + n + 1, a + n);
  }
  const m = { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
  expect(() => autoTrimLine(m, 0.5)).not.toThrow();
});
