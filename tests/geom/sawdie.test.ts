import { beforeAll, expect, it } from 'vitest';
import { synthArch } from '../fixtures/synth';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { fromManifold, getManifold, lib, toManifold, validateForPrint } from '../../src/geom/manifold';
import type { IndexedMesh } from '../../src/geom/mesh';

beforeAll(async () => { await getManifold(); });

function roundDieOn(lower: IndexedMesh): { die: IndexedMesh; c: number[] } {
  const P = lower.positions;
  let top = 0;
  for (let v = 0; v < P.length / 3; v++) if (P[3 * v + 2] > P[3 * top + 2]) top = v;
  const c = [P[3 * top], P[3 * top + 1], P[3 * top + 2]];
  return { die: fromManifold(lib().Manifold.cylinder(40, 2, 2, 48, true).translate([c[0], c[1], c[2] + 3 - 20])), c };
}
const zRange = (m: IndexedMesh) => { let lo = Infinity, hi = -Infinity; for (let i = 2; i < m.positions.length; i += 3) { lo = Math.min(lo, m.positions[i]); hi = Math.max(hi, m.positions[i]); } return [lo, hi]; };

it('a removable die comes out as its own piece with a tapered post, and the model gets a matching socket', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { die, c } = roundDieOn(lower);
  const p = defaultParams(null, lower);
  const out = await buildModels(null, lower, { ...p, hinge: null, dies: [{ arch: 'lower', mesh: die, removable: true }] });
  const model = out.lower!, piece = out.dies![0];
  expect(out.dies).toHaveLength(1);
  expect(out.dies![0].arch).toBe('lower');
  expect(validateForPrint(toManifold(model)).ok).toBe(true);
  expect(validateForPrint(toManifold(piece.mesh)).ok).toBe(true);
  // the die top is on the piece, not on the model
  expect(zRange(piece.mesh)[1]).toBeCloseTo(c[2] + 3, 2);
  expect(zRange(model)[1]).toBeLessThan(c[2] + 3 - 0.5);
  // the post reaches well into the model, and the piece sits in its socket without touching the model
  expect(zRange(piece.mesh)[0]).toBeLessThan(c[2] - 4);
  expect(toManifold(model).intersect(toManifold(piece.mesh)).volume()).toBeLessThan(0.05);
}, 180000);
