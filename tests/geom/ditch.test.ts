import { expect, it } from 'vitest';
import { synthArch } from '../fixtures/synth';
import { ditchBelowMargin } from '../../src/geom/ditch';
import { marginLoop } from '../fixtures/margin';

it('pushes the gum just below the margin in by the depth, and leaves the margin and the prep alone', () => {
  const m = synthArch({ arch: 'lower', tris: 80000 });
  const { loop, dc } = marginLoop(m);
  const out = ditchBelowMargin(m, loop, { widthMm: 1, depthMm: 0.8 });
  expect(out.indices).toBe(m.indices);
  const P = m.positions, Q = out.positions;
  const moved = (v: number) => Math.hypot(Q[3 * v] - P[3 * v], Q[3 * v + 1] - P[3 * v + 1], Q[3 * v + 2] - P[3 * v + 2]);
  for (const v of loop) expect(moved(v)).toBe(0);
  const r0 = Math.max(...Array.from(loop, dc));
  let near = 0, nearOk = 0, far = 0;
  for (let v = 0; v < P.length / 3; v++) {
    const r = dc(v);
    if (r < 1.5) expect(moved(v)).toBe(0); // prep side
    if (r > r0 + 0.1 && r < r0 + 0.4) { near++; if (Math.abs(moved(v) - 0.8) < 0.1) nearOk++; }
    if (r > r0 + 1.6) { far++; expect(moved(v)).toBe(0); }
  }
  expect(near).toBeGreaterThan(10);
  expect(nearOk / near).toBeGreaterThan(0.8);
  expect(far).toBeGreaterThan(1000);
});

it('the ditch goes into the model, not out of it', () => {
  const m = synthArch({ arch: 'lower', tris: 80000 });
  const { loop } = marginLoop(m);
  const out = ditchBelowMargin(m, loop, { widthMm: 1, depthMm: 0.8 });
  // synth lower arch: occlusal faces up (+z); the gum around the top patch must go down
  let dz = 0;
  for (let v = 0; v < m.positions.length / 3; v++) dz += out.positions[3 * v + 2] - m.positions[3 * v + 2];
  expect(dz).toBeLessThan(0);
});
