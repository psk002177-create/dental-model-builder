import { expect, it } from 'vitest';
import { extrudeToBase, isSimplePolygon } from '../../src/geom/base';
import { autoTrimLine, cutAlongTrim } from '../../src/geom/trim';
import { fitOcclusalFrame, fromFrame, toFrame } from '../../src/geom/frame';
import { outerLoop, transformPoint, type IndexedMesh } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';
import { isClosedOriented, signedVolume } from './helpers';

/** A tissue flap at the edge of the scan that folds back over the arch: its outline seen from above crosses itself. */
function foldedCut() {
  const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
  const frame = fitOcclusalFrame(up, lo);
  const cut = cutAlongTrim(lo, autoTrimLine(lo, 1), frame, 'lower');
  const T = toFrame(frame), F = fromFrame(frame);
  const L = outerLoop(cut)!;
  const P = Float32Array.from(cut.positions);
  const n = L.length;
  const c = [0, 0];
  for (const v of L) { const q = transformPoint(T, P.subarray(3 * v, 3 * v + 3)); c[0] += q[0] / n; c[1] += q[1] / n; }
  // find the boundary point farthest from the centre (outer side) and pull a run around it across the arch
  let far = 0, fd = -1;
  L.forEach((v, i) => { const q = transformPoint(T, P.subarray(3 * v, 3 * v + 3)); const d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d > fd) { fd = d; far = i; } });
  for (let k = -Math.round(n * 0.03); k <= Math.round(n * 0.03); k++) {
    const i = (far + k + n) % n;
    const q = transformPoint(T, P.subarray(3 * L[i], 3 * L[i] + 3));
    const dx = q[0] - c[0], dy = q[1] - c[1], r = Math.hypot(dx, dy) || 1;
    const moved = transformPoint(F, [q[0] - (16 * dx) / r, q[1] - (16 * dy) / r, q[2]]);
    P.set(moved, 3 * L[i]);
  }
  const m: IndexedMesh = { positions: P, indices: cut.indices };
  const proj = Array.from(L, (v) => { const q = transformPoint(T, P.subarray(3 * v, 3 * v + 3)); return [q[0], q[1]] as [number, number]; });
  return { m, frame, simple: isSimplePolygon(proj) };
}

it('a folded (self-crossing) outline is untangled automatically instead of failing', () => {
  const { m, frame, simple } = foldedCut();
  expect(simple).toBe(false);
  const solid = extrudeToBase(m, frame, 'lower', 15);
  expect(isClosedOriented(solid)).toBe(true);
  expect(signedVolume(solid)).toBeGreaterThan(0);
});

it('the untangled model still hollows into one printable piece', async () => {
  const { getManifold, toManifold, validateForPrint } = await import('../../src/geom/manifold');
  const { hollowOpenBottom } = await import('../../src/geom/hollow');
  await getManifold();
  const { m, frame } = foldedCut();
  const solid = toManifold(extrudeToBase(m, frame, 'lower', 15));
  const out = hollowOpenBottom(solid, frame, 'lower', { wall: 2, ventCount: 2, ventDia: 2 });
  expect(validateForPrint(out).ok).toBe(true);
}, 120000);
