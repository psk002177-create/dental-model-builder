import { beforeAll, expect, it } from 'vitest';
import { synthArch } from '../fixtures/synth';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { fromManifold, getManifold, lib, toManifold, validateForPrint } from '../../src/geom/manifold';
import type { IndexedMesh } from '../../src/geom/mesh';

beforeAll(async () => { await getManifold(); });

function roundDieOn(lower: IndexedMesh, middle = false): { die: IndexedMesh; c: number[] } {
  const P = lower.positions;
  let x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); }
  const ok = (v: number) => !middle || Math.abs(P[3 * v] - (x0 + x1) / 2) < 0.15 * (x1 - x0);
  let top = -1;
  for (let v = 0; v < P.length / 3; v++) if (ok(v) && (top < 0 || P[3 * v + 2] > P[3 * top + 2])) top = v;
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

it('the socket under a removable die is closed at the bottom, so the die rests on a floor in the model', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { die, c } = roundDieOn(lower, true);
  const p = defaultParams(null, lower);
  // a low base: an 8mm post would reach through it
  const out = await buildModels(null, lower, { ...p, height: { ...p.height, lower: 10 }, hinge: null, dies: [{ arch: 'lower', mesh: die, removable: true }] });
  const model = toManifold(out.lower!), floor = zRange(out.lower!)[0];
  const post = zRange(out.dies![0].mesh)[0];
  // the post ends above the model's bottom, with the socket floor under it
  expect(post).toBeGreaterThanOrEqual(floor + 1 - 1e-3);
  const probe = lib().Manifold.cube([0.6, 0.6, 0.6], true).translate([c[0], c[1], (floor + post) / 2]);
  expect(model.intersect(probe).volume()).toBeGreaterThan(0.2);
}, 180000);

it('with a very low base the post gets shorter so 1mm+ of floor stays under it, and the die bottom has a key that sits in the floor', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { die, c } = roundDieOn(lower, true);
  const p = defaultParams(null, lower);
  const out = await buildModels(null, lower, { ...p, height: { ...p.height, lower: 9.5 }, hinge: null, dies: [{ arch: 'lower', mesh: die, removable: true }] });
  const model = toManifold(out.lower!), floor = zRange(out.lower!)[0];
  const piece = out.dies![0].mesh;
  const low = zRange(piece)[0];
  expect(low).toBeGreaterThanOrEqual(floor + 1 - 1e-3);
  // the lowest part of the piece is a narrow key on the axis, not the whole post bottom
  const P = piece.positions;
  let far = 0;
  for (let i = 0; i < P.length; i += 3) if (P[i + 2] < low + 0.05) far = Math.max(far, Math.hypot(P[i] - c[0], P[i + 1] - c[1]));
  expect(far).toBeLessThan(1.2);
  // the floor under the key is solid
  const probe = lib().Manifold.cube([0.6, 0.6, 0.6], true).translate([c[0], c[1], floor + 0.5]);
  expect(model.intersect(probe).volume()).toBeGreaterThan(0.2);
  expect(model.intersect(toManifold(piece)).volume()).toBeLessThan(0.05);
}, 180000);

it('a tilted die still leaves a closed floor: the post stops 1mm above the model bottom all round', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { c } = roundDieOn(lower, true);
  // the same round die, leaning 20° (abutments are often not upright)
  const die = fromManifold(lib().Manifold.cylinder(40, 2, 2, 48, true).translate([0, 0, 3 - 20]).rotate([20, 0, 0]).translate([c[0], c[1], c[2]]));
  const p = defaultParams(null, lower);
  const out = await buildModels(null, lower, { ...p, height: { ...p.height, lower: 10 }, hinge: null, dies: [{ arch: 'lower', mesh: die, removable: true }] });
  const floor = zRange(out.lower!)[0];
  expect(zRange(out.dies![0].mesh)[0]).toBeGreaterThanOrEqual(floor + 1 - 1e-3);
  expect(toManifold(out.lower!).intersect(toManifold(out.dies![0].mesh)).volume()).toBeLessThan(0.05);
}, 180000);
