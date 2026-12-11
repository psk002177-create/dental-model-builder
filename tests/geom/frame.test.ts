import { expect, it } from 'vitest';
import { fitOcclusalFrame, fromFrame, tiltFrame, toFrame } from '../../src/geom/frame';
import { applyMat4, mat4, mulMat4, transformPoint, type Vec3 } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';

const ang = (a: Vec3, b: Vec3) =>
  (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(...a) / Math.hypot(...b))) * 180) / Math.PI;
const signedDot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

it('fits synthetic occlusal plane', () => {
  const c = Math.cos(0.4), s = Math.sin(0.4), c2 = Math.cos(0.3), s2 = Math.sin(0.3);
  const Rz = mat4([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const Rx = mat4([1, 0, 0, 0, 0, c2, s2, 0, 0, -s2, c2, 0, 5, -3, 12, 1]);
  const R = mulMat4(Rx, Rz);
  const up = applyMat4(synthArch({ arch: 'upper' }), R), lo = applyMat4(synthArch({ arch: 'lower' }), R);
  const f = fitOcclusalFrame(up, lo);
  const o = transformPoint(R, [0, 0, 0]);
  const ez = transformPoint(R, [0, 0, 1]).map((v, i) => v - o[i]) as Vec3;
  const ey = transformPoint(R, [0, 1, 0]).map((v, i) => v - o[i]) as Vec3;
  expect(ang(f.z, ez)).toBeLessThan(1);
  expect(signedDot(f.z, ez)).toBeGreaterThan(0); // +z toward upper
  expect(ang(f.y, ey)).toBeLessThan(5);
  expect(signedDot(f.y, ey)).toBeGreaterThan(0); // +y anterior
});

it('frame matrices are inverse and tilt rotates z', () => {
  const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
  const f = fitOcclusalFrame(up, lo);
  const p: Vec3 = [3, 4, 5];
  const back = transformPoint(fromFrame(f), transformPoint(toFrame(f), p));
  back.forEach((v, i) => expect(Math.abs(v - p[i])).toBeLessThan(1e-9));
  const t = tiltFrame(f, 10, 0);
  expect(Math.abs(ang(t.z, f.z) - 10)).toBeLessThan(1e-6);
});
