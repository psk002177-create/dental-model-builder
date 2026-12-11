import { describe, expect, it } from 'vitest';
import { boundaryLoops, cleanMesh, triCount, vertexAdjacency, type IndexedMesh } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';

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
