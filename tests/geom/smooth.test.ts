import { expect, it } from 'vitest';
import { extrudeToBase } from '../../src/geom/base';
import { autoTrimLine, cutAlongTrim } from '../../src/geom/trim';
import { fitOcclusalFrame, fromFrame, toFrame } from '../../src/geom/frame';
import { fillHoles, outerLoop, transformPoint, type IndexedMesh, type Vec3 } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';
import { punchHole } from '../fixtures/holes';
import { isClosedOriented } from './helpers';

function rimStats(m: IndexedMesh, frame: ReturnType<typeof fitOcclusalFrame>) {
  const T = toFrame(frame);
  const nv = m.positions.length / 3;
  const solid = extrudeToBase(m, frame, 'lower', 15);
  expect(isClosedOriented(solid)).toBe(true);
  const rim: Vec3[] = [];
  for (let v = nv; v < solid.positions.length / 3; v++) {
    const q = transformPoint(T, solid.positions.subarray(3 * v, 3 * v + 3));
    if (q[2] > -15 + 0.01) rim.push(q);
  }
  let sumTurn = 0, maxStep = 0;
  for (let i = 0; i < rim.length; i++) {
    const a = rim[(i - 1 + rim.length) % rim.length], b = rim[i], c = rim[(i + 1) % rim.length];
    const u = [b[0] - a[0], b[1] - a[1]], w = [c[0] - b[0], c[1] - b[1]];
    const cos = (u[0] * w[0] + u[1] * w[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1]) || 1);
    sumTurn += Math.acos(Math.min(1, Math.max(-1, cos))) * 180 / Math.PI;
    maxStep = Math.max(maxStep, Math.abs(c[2] - b[2]));
  }
  return { count: rim.length, sumTurn, maxStep };
}

it('the base wall goes straight down from a smoothed rim even when the trim edge is ragged', () => {
  const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
  const frame = fitOcclusalFrame(up, lo);
  const cut = cutAlongTrim(lo, autoTrimLine(lo, 1), frame, 'lower');
  const T = toFrame(frame), F = fromFrame(frame);
  const P = Float32Array.from(cut.positions);
  const L = outerLoop(cut)!;
  L.forEach((v, i) => { // ragged scan edge: zigzag in and out, up and down
    const q = transformPoint(T, P.subarray(3 * v, 3 * v + 3));
    const r = Math.hypot(q[0], q[1]) || 1, s = i % 2 ? 0.6 : -0.6;
    P.set(transformPoint(F, [q[0] + (s * q[0]) / r, q[1] + (s * q[1]) / r, q[2] + s * 0.8]), 3 * v);
  });
  const ragged = rimStats({ positions: P, indices: cut.indices }, frame);
  const clean = rimStats(cut, frame);
  expect(ragged.count).toBeGreaterThan(50);
  // total turning of the rim ≈ that of a clean edge (a zigzag would add hundreds of degrees)
  expect(ragged.sumTurn).toBeLessThan(clean.sumTurn * 1.15 + 20);
  expect(ragged.maxStep).toBeLessThan(clean.maxStep * 1.3 + 0.1); // height follows the edge without its zigzag
});

function normal(P: Float32Array, a: number, b: number, c: number): Vec3 {
  const u = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]];
  const w = [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]];
  const n: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

it('a filled hole is a smooth patch, not a fan from one point', () => {
  const holed = punchHole(synthArch({ arch: 'lower' }), 2);
  const { mesh } = fillHoles(holed);
  const P = mesh.positions, I = mesh.indices;
  const first = holed.indices.length / 3;
  expect(P.length / 3 - holed.positions.length / 3).toBeGreaterThan(5); // interior points, not one centre
  const edgeTri = new Map<string, number[]>();
  for (let t = 0; t < I.length / 3; t++) for (let k = 0; k < 3; k++) {
    const a = I[3 * t + k], b = I[3 * t + (k + 1) % 3];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    (edgeTri.get(key) ?? edgeTri.set(key, []).get(key)!).push(t);
  }
  let worst = 0;
  for (const ts of edgeTri.values()) {
    if (ts.length !== 2 || (ts[0] < first && ts[1] < first)) continue;
    const n1 = normal(P, I[3 * ts[0]], I[3 * ts[0] + 1], I[3 * ts[0] + 2]), n2 = normal(P, I[3 * ts[1]], I[3 * ts[1] + 1], I[3 * ts[1] + 2]);
    worst = Math.max(worst, Math.acos(Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2])) * 180 / Math.PI);
  }
  expect(worst).toBeLessThan(30);
});
