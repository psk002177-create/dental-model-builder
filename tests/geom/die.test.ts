import { beforeAll, expect, it } from 'vitest';
import { synthArch } from '../fixtures/synth';
import { attachArch, closeOpenDie, looksLikeDie } from '../../src/geom/die';
import { dieDitchCutter } from '../../src/geom/ditch';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { fromManifold, getManifold, lib, toManifold, validateForPrint } from '../../src/geom/manifold';
import { toFrame } from '../../src/geom/frame';
import { boundaryLoops, transformPoint, type IndexedMesh } from '../../src/geom/mesh';

beforeAll(async () => { await getManifold(); });

/** a closed box standing on the top of the lower arch's front, its root reaching far below the model floor */
function dieOn(lower: IndexedMesh): IndexedMesh {
  const P = lower.positions;
  let top = 0;
  for (let v = 0; v < P.length / 3; v++) if (P[3 * v + 2] > P[3 * top + 2]) top = v;
  const c = [P[3 * top], P[3 * top + 1], P[3 * top + 2]];
  return fromManifold(lib().Manifold.cube([4, 4, 40], true).translate([c[0], c[1], c[2] + 3 - 20]));
}

it('a small closed piece looks like a die; an open arch scan does not', () => {
  const lower = synthArch({ arch: 'lower' });
  expect(looksLikeDie(dieOn(lower))).toBe(true);
  expect(looksLikeDie(lower)).toBe(false);
});

it('a die is attached to the arch it sits on', () => {
  const upper = synthArch({ arch: 'upper' }), lower = synthArch({ arch: 'lower' });
  expect(attachArch(dieOn(lower), upper, lower)).toBe('lower');
  expect(attachArch(dieOn(lower), null, lower)).toBe('lower');
});

it('a die is merged into its model as one printable piece, cut flat at the floor', async () => {
  const lower = synthArch({ arch: 'lower' });
  const die = dieOn(lower);
  const p = defaultParams(null, lower);
  const out = (await buildModels(null, lower, { ...p, hinge: null, dies: [{ arch: 'lower', mesh: die }] })).lower!;
  expect(validateForPrint(toManifold(out)).ok).toBe(true);
  const T = toFrame(p.frame);
  let minZ = Infinity, maxZ = -Infinity;
  for (let v = 0; v < out.positions.length / 3; v++) { const z = transformPoint(T, out.positions.subarray(3 * v, 3 * v + 3))[2]; minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  let dieTop = -Infinity;
  for (let v = 0; v < die.positions.length / 3; v++) dieTop = Math.max(dieTop, transformPoint(T, die.positions.subarray(3 * v, 3 * v + 3))[2]);
  expect(maxZ).toBeCloseTo(dieTop, 3); // the die is in the model
  const plain = (await buildModels(null, lower, { ...p, hinge: null })).lower!;
  let plainMin = Infinity;
  for (let v = 0; v < plain.positions.length / 3; v++) plainMin = Math.min(plainMin, transformPoint(T, plain.positions.subarray(3 * v, 3 * v + 3))[2]);
  expect(minZ).toBeGreaterThan(plainMin - 1e-3); // nothing sticks out under the floor
}, 120000);

/** a round die (abutment) standing on the lower arch's highest point, its root far below the floor */
function roundDieOn(lower: IndexedMesh): { die: IndexedMesh; c: number[] } {
  const P = lower.positions;
  let top = 0;
  for (let v = 0; v < P.length / 3; v++) if (P[3 * v + 2] > P[3 * top + 2]) top = v;
  const c = [P[3 * top], P[3 * top + 1], P[3 * top + 2]];
  return { die: fromManifold(lib().Manifold.cylinder(40, 2, 2, 48, true).translate([c[0], c[1], c[2] + 3 - 20])), c };
}

it('ditching around a die: the model is cut down in a ring around the die, and the die stays whole', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { die, c } = roundDieOn(lower);
  const p = defaultParams(null, lower);
  const cutter = dieDitchCutter(die, lower, p.frame.z, { widthMm: 1, depthMm: 1 })!;
  expect(cutter).not.toBeNull();
  expect(toManifold(cutter).volume()).toBeGreaterThan(1);
  const ringTop = (m: IndexedMesh) => {
    let h = -Infinity;
    for (let v = 0; v < m.positions.length / 3; v++) {
      const x = m.positions[3 * v] - c[0], y = m.positions[3 * v + 1] - c[1], r = Math.hypot(x, y);
      if (r > 2.3 && r < 2.9) h = Math.max(h, m.positions[3 * v + 2]);
    }
    return h;
  };
  const plain = (await buildModels(null, lower, { ...p, hinge: null, dies: [{ arch: 'lower', mesh: die }] })).lower!;
  const ditched = (await buildModels(null, lower, { ...p, hinge: null, dies: [{ arch: 'lower', mesh: die }], ditchCutters: [{ arch: 'lower', mesh: cutter }] })).lower!;
  expect(validateForPrint(toManifold(ditched)).ok).toBe(true);
  expect(ringTop(ditched)).toBeLessThan(ringTop(plain) - 0.5);
  // the die's top is untouched
  let top = -Infinity;
  for (let v = 0; v < ditched.positions.length / 3; v++) top = Math.max(top, ditched.positions[3 * v + 2]);
  expect(top).toBeCloseTo(c[2] + 3, 2);
}, 180000);

it('margin depth moves the ditch down below the gum line by that much', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { die, c } = roundDieOn(lower);
  const p = defaultParams(null, lower);
  const zMin = (m: IndexedMesh) => { let lo = Infinity; for (let i = 2; i < m.positions.length; i += 3) lo = Math.min(lo, m.positions[i]); return lo; };
  const a = dieDitchCutter(die, lower, p.frame.z, { widthMm: 1, depthMm: 1 })!;
  const b = dieDitchCutter(die, lower, p.frame.z, { widthMm: 1, depthMm: 1, marginDepthMm: 1.5 })!;
  expect(zMin(a) - zMin(b)).toBeGreaterThan(1.2);
  // the view-only ring stays close to the gum instead of reaching above it like the cutter
  const v = dieDitchCutter(die, lower, p.frame.z, { widthMm: 1, depthMm: 1 }, true)!;
  let top = -Infinity; for (let i = 2; i < v.positions.length; i += 3) top = Math.max(top, v.positions[i]);
  let topA = -Infinity; for (let i = 2; i < a.positions.length; i += 3) topA = Math.max(topA, a.positions[i]);
  expect(topA - top).toBeGreaterThan(1);
  void c;
});

it('ditching takes away the model under a die shoulder too, so no lip of model hides the margin', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { c } = roundDieOn(lower);
  const M = lib().Manifold;
  // abutment: narrow root, wider shoulder (margin) from c-0.5 up
  const die = fromManifold(M.union([
    M.cylinder(16.5, 1.6, 1.6, 48, false).translate([c[0], c[1], c[2] - 17]),
    M.cylinder(3.5, 2.2, 2.2, 48, false).translate([c[0], c[1], c[2] - 0.5]),
  ]));
  const p = defaultParams(null, lower);
  const cutter = dieDitchCutter(die, lower, p.frame.z, { widthMm: 1, depthMm: 1 })!;
  // a small probe under the shoulder, outside the root
  const probe = M.cube([0.2, 0.2, 0.2], true).translate([c[0], c[1] + 1.9, c[2] - 0.9]);
  const left = (m: IndexedMesh) => toManifold(m).intersect(probe).volume();
  const plain = (await buildModels(null, lower, { ...p, hinge: null, dies: [{ arch: 'lower', mesh: die }] })).lower!;
  expect(left(plain)).toBeGreaterThan(0.005); // there is model there without ditching
  const ditched = (await buildModels(null, lower, { ...p, hinge: null, dies: [{ arch: 'lower', mesh: die }], ditchCutters: [{ arch: 'lower', mesh: cutter }] })).lower!;
  expect(validateForPrint(toManifold(ditched)).ok).toBe(true);
  expect(left(ditched)).toBeLessThan(1e-4);
}, 180000);

it('the ditch follows the abutment margin (its widest edge) when the gum sits above it', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { c } = roundDieOn(lower);
  const M = lib().Manifold;
  // implant abutment: thin post, flaring out to a wide margin at c-3.5, narrower core above
  const die = fromManifold(M.union([
    M.cylinder(12, 1.2, 1.2, 48, false).translate([c[0], c[1], c[2] - 17]),
    M.cylinder(1.5, 1.2, 2.6, 48, false).translate([c[0], c[1], c[2] - 5]),
    M.cylinder(6.5, 2.0, 2.0, 48, false).translate([c[0], c[1], c[2] - 3.5]),
  ]).refineToLength(0.3)); // dense, like a real scan
  const p = defaultParams(null, lower);
  const zMin = (m: IndexedMesh) => { let lo = Infinity; for (let i = 2; i < m.positions.length; i += 3) lo = Math.min(lo, m.positions[i]); return lo; };
  const cut = dieDitchCutter(die, lower, p.frame.z, { widthMm: 1, depthMm: 1 })!;
  // groove floor 1mm below the margin, not 1mm below the gum (the gum is well above it)
  expect(zMin(cut)).toBeLessThan(c[2] - 4.2);
  expect(zMin(cut)).toBeGreaterThan(c[2] - 4.8);
});

it('a neighbouring tooth right next to the die does not pull the ditch up', () => {
  const lower = synthArch({ arch: 'lower' });
  const { die, c } = roundDieOn(lower);
  // a tall neighbour standing 0.8mm from the die (r=2), dense like a scan
  const nb = fromManifold(lib().Manifold.cube([3, 3, 8], false).translate([c[0] + 2.8, c[1] - 1.5, c[2] - 3]).refineToLength(0.3));
  const scan: IndexedMesh = { positions: Float32Array.from([...lower.positions, ...nb.positions]), indices: lower.indices };
  const p = defaultParams(null, lower);
  const zMax = (m: IndexedMesh) => { let hi = -Infinity; for (let i = 2; i < m.positions.length; i += 3) hi = Math.max(hi, m.positions[i]); return hi; };
  const base = dieDitchCutter(die, lower, p.frame.z, { widthMm: 1, depthMm: 1 }, true)!;
  const near = dieDitchCutter(die, scan, p.frame.z, { widthMm: 1, depthMm: 1 }, true)!;
  expect(zMax(near) - zMax(base)).toBeLessThan(1.2);
  const cut = dieDitchCutter(die, scan, p.frame.z, { widthMm: 1, depthMm: 1 })!;
  expect(zMax(cut)).toBeLessThan(c[2] + 2.5); // does not reach up the neighbour (top at c+5)
});

it('an abutment scanned as an open tube (screw hole and bottom open) is closed into a die', () => {
  // open tube: a cylinder with both caps taken off
  const cyl = fromManifold(lib().Manifold.cylinder(6, 2.5, 2.5, 48, true).refineToLength(0.5));
  const P = cyl.positions, keep: number[] = [];
  for (let t = 0; t < cyl.indices.length / 3; t++) {
    const zs = [0, 1, 2].map((k) => P[3 * cyl.indices[3 * t + k] + 2]);
    if (!zs.every((z) => Math.abs(Math.abs(z) - 3) < 1e-4)) keep.push(cyl.indices[3 * t], cyl.indices[3 * t + 1], cyl.indices[3 * t + 2]);
  }
  const tube: IndexedMesh = { positions: P, indices: Uint32Array.from(keep) };
  expect(looksLikeDie(tube)).toBe(false);
  const die = closeOpenDie(tube)!;
  expect(die).not.toBeNull();
  expect(looksLikeDie(die)).toBe(true);
  expect(validateForPrint(toManifold(die)).ok).toBe(true);
  // a big open arch is not taken for one
  expect(closeOpenDie(synthArch({ arch: 'lower' }))).toBeNull();
});

/** A thin curved scrap of scan surface (a flap of gum floating off the model), open or closed. */
function scrap(closed: boolean): IndexedMesh {
  const nu = 20, nv = 5, pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const u = i / nu, v = j / nv;
    pos.push(u * 12, v * 3, 1.5 * Math.sin(u * Math.PI)); // 12 × 3mm, gently bent
  }
  const at = (i: number, j: number) => i * (nv + 1) + j;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) idx.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  const m = { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
  if (!closed) return m;
  // a 0.3mm thick sliver: the same sheet again, offset and flipped, with the rim closed by fillHoles
  const n = pos.length / 3, p2 = [...pos], i2 = [...idx];
  for (let k = 0; k < n; k++) p2.push(pos[3 * k], pos[3 * k + 1], pos[3 * k + 2] - 0.3);
  for (let t = 0; t < idx.length; t += 3) i2.push(idx[t] + n, idx[t + 2] + n, idx[t + 1] + n);
  const at2 = (i: number, j: number) => at(i, j);
  const rim: [number, number][] = [];
  for (let i = 0; i < nu; i++) rim.push([at2(i, 0), at2(i + 1, 0)], [at2(i + 1, nv), at2(i, nv)]);
  for (let j = 0; j < nv; j++) rim.push([at2(nu, j), at2(nu, j + 1)], [at2(0, j + 1), at2(0, j)]);
  for (const [a, b] of rim) i2.push(a, b + n, b, a, a + n, b + n);
  return { positions: new Float32Array(p2), indices: new Uint32Array(i2) };
}

it('a thin scrap of scan surface is not taken for a die, open or closed', () => {
  expect(closeOpenDie(scrap(false))).toBeNull();
  expect(boundaryLoops(scrap(true))).toHaveLength(0);
  expect(looksLikeDie(scrap(true))).toBe(false);
});

it('a tooth-sized hollow shell (closed, but with thin walls) is still a die', async () => {
  await getManifold();
  const { Manifold } = lib();
  const shell = fromManifold(Manifold.cylinder(6, 2.5, 2.5, 32, true).subtract(Manifold.cylinder(5.6, 2.3, 2.3, 32, true)));
  expect(boundaryLoops(shell)).toHaveLength(0);
  expect(looksLikeDie(shell)).toBe(true);
});
