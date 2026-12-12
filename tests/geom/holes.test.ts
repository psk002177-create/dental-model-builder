import { expect, it } from 'vitest';
import { synthArch } from '../fixtures/synth';
import { boundaryLoops, fillHoles, type IndexedMesh } from '../../src/geom/mesh';
import { autoTrimLine } from '../../src/geom/trim';
import { punchHole } from '../fixtures/holes';

const loopLength = (m: IndexedMesh, l: Uint32Array) => {
  let s = 0;
  for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; s += Math.hypot(m.positions[3 * a] - m.positions[3 * b], m.positions[3 * a + 1] - m.positions[3 * b + 1], m.positions[3 * a + 2] - m.positions[3 * b + 2]); }
  return s;
};

it('fills inner holes and keeps the outer edge of the scan open', () => {
  const holed = punchHole(synthArch({ arch: 'lower' }));
  expect(boundaryLoops(holed).length).toBe(2);
  const { mesh, filled } = fillHoles(holed);
  expect(filled).toBe(1);
  const loops = boundaryLoops(mesh);
  expect(loops.length).toBe(1);
  expect(loopLength(mesh, loops[0])).toBeGreaterThan(100); // the outer edge
  // consistent winding: no directed edge appears twice
  const seen = new Set<string>();
  for (let t = 0; t < mesh.indices.length / 3; t++) for (let k = 0; k < 3; k++) {
    const key = `${mesh.indices[3 * t + k]},${mesh.indices[3 * t + (k + 1) % 3]}`;
    expect(seen.has(key)).toBe(false);
    seen.add(key);
  }
});

it('a scan with no inner hole is left as it is', () => {
  const m = synthArch({ arch: 'lower' });
  const { mesh, filled } = fillHoles(m);
  expect(filled).toBe(0);
  expect(mesh.indices.length).toBe(m.indices.length);
});

it('the automatic trim line follows the outer edge even when the scan has a hole', () => {
  const clean = synthArch({ arch: 'lower' });
  const holed = punchHole(clean);
  const a = autoTrimLine(clean, 1), b = autoTrimLine(holed, 1);
  expect(loopLength(holed, b.pathVerts)).toBeGreaterThan(0.8 * loopLength(clean, a.pathVerts));
});
