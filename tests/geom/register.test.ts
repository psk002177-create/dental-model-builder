import { describe, expect, it } from 'vitest';
import { icp, kabsch, occlusionStatus } from '../../src/geom/register';
import { applyMat4, mat4, transformPoint, type Mat4, type Vec3 } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';

function rigid(axis: Vec3, deg: number, t: Vec3): Mat4 {
  const [x, y, z] = (() => { const l = Math.hypot(...axis); return axis.map((v) => v / l) as Vec3; })();
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return mat4([
    c + x * x * C, y * x * C + z * s, z * x * C - y * s, 0,
    x * y * C - z * s, c + y * y * C, z * y * C + x * s, 0,
    x * z * C + y * s, y * z * C - x * s, c + z * z * C, 0,
    t[0], t[1], t[2], 1,
  ]);
}

describe('registration', () => {
  it('kabsch recovers rigid transform', () => {
    const T = rigid([1, 2, 3], 25, [4, -2, 7]);
    const src: Vec3[] = [[0, 0, 0], [10, 1, 0], [3, 8, 2], [-4, 2, 5]];
    const dst = src.map((p) => transformPoint(T, p));
    const R = kabsch(src, dst);
    src.forEach((p, i) => {
      const q = transformPoint(R, p);
      for (let k = 0; k < 3; k++) expect(Math.abs(q[k] - dst[i][k])).toBeLessThan(1e-6);
    });
  });

  it('icp aligns lower to bite within 0.05mm', () => {
    const fixed = synthArch({ arch: 'lower' });
    const moving = applyMat4(fixed, rigid([0.3, 1, 0.2], 2, [1, 0.5, -0.5]));
    const { T, rms } = icp(moving, fixed, mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    expect(rms).toBeLessThan(0.02);
    const out = applyMat4(moving, T);
    let maxErr = 0;
    for (let i = 0; i < out.positions.length; i++) maxErr = Math.max(maxErr, Math.abs(out.positions[i] - fixed.positions[i]));
    expect(maxErr).toBeLessThan(0.05);
  });

  it('detects occlusion', () => {
    const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
    expect(occlusionStatus(up, lo).inOcclusion).toBe(true);
    const far = applyMat4(lo, mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1]));
    expect(occlusionStatus(up, far).inOcclusion).toBe(false);
  });

  it('overlapping arches are reported, not moved', () => {
    const up = synthArch({ arch: 'upper' });
    const lo = applyMat4(synthArch({ arch: 'lower' }), mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0.5, 1]));
    const before = lo.positions.slice();
    const st = occlusionStatus(up, lo);
    expect(st.overlapArea).toBeGreaterThan(0);
    expect(st.minGap).toBeLessThan(0);
    expect(lo.positions).toEqual(before);
  });
});
