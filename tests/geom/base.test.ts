import { describe, expect, it } from 'vitest';
import { autoHeight, extrudeToBase } from '../../src/geom/base';
import { autoTrimLine, cutAlongTrim } from '../../src/geom/trim';
import { fitOcclusalFrame, toFrame } from '../../src/geom/frame';
import { boundaryLoops, transformPoint, type IndexedMesh, type Arch } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';
import { isClosedOriented, signedVolume } from './helpers';

function prep(depth: number, arch: Arch = 'lower') {
  const up = synthArch({ arch: 'upper', depth }), lo = synthArch({ arch: 'lower', depth });
  const frame = fitOcclusalFrame(up, lo);
  const m = arch === 'lower' ? lo : up;
  return { frame, cut: cutAlongTrim(m, autoTrimLine(m, 1), frame, arch) };
}

function zRange(m: IndexedMesh, frame: ReturnType<typeof fitOcclusalFrame>) {
  const T = toFrame(frame);
  let mn = Infinity, mx = -Infinity;
  for (let v = 0; v < m.positions.length / 3; v++) {
    const z = transformPoint(T, m.positions.subarray(3 * v, 3 * v + 3))[2];
    mn = Math.min(mn, z); mx = Math.max(mx, z);
  }
  return [mn, mx];
}

function segsCross(a: number[], b: number[], c: number[], d: number[]) {
  const o = (p: number[], q: number[], r: number[]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

describe('base', () => {
  it('auto height respects both minimums', () => {
    const s = prep(4);
    expect(autoHeight(s.cut, s.frame, 'lower')).toBe(15);
    const d = prep(18);
    const h = autoHeight(d.cut, d.frame, 'lower');
    const [mn] = zRange(d.cut, d.frame);
    expect(h).toBeCloseTo(-mn + 3, 6);
    expect(h).toBeGreaterThan(15);
  });

  it('auto height for upper uses its own side', () => {
    const d = prep(18, 'upper');
    const [, mx] = zRange(d.cut, d.frame);
    expect(autoHeight(d.cut, d.frame, 'upper')).toBeCloseTo(mx + 3, 6);
  });

  it('base is watertight', () => {
    for (const arch of ['lower', 'upper'] as const) {
      const { cut, frame } = prep(10, arch);
      const solid = extrudeToBase(cut, frame, arch, 20);
      expect(isClosedOriented(solid)).toBe(true);
      expect(signedVolume(solid)).toBeGreaterThan(0);
      const [mn, mx] = zRange(solid, frame);
      if (arch === 'lower') expect(mn).toBeCloseTo(-20, 3); else expect(mx).toBeCloseTo(20, 3);
    }
  });

  it('self-intersecting projected loop is repaired', () => {
    const { cut, frame } = prep(10);
    const L = boundaryLoops(cut)[0];
    const P = cut.positions.slice();
    // push vertex i forward past its next two neighbours along the loop → projection folds over itself
    for (const i of [50, 200, 400]) {
      const a = L[i], c = L[i + 3];
      for (let k = 0; k < 2; k++) P[3 * a + k] = P[3 * c + k] + (P[3 * c + k] - P[3 * L[i + 2] + k]) * 0.5;
    }
    const bent = { positions: P, indices: cut.indices };
    const solid = extrudeToBase(bent, frame, 'lower', 20);
    expect(isClosedOriented(solid)).toBe(true);
    // bottom polygon (vertices at z=-20) must be simple
    const T = toFrame(frame);
    const bottom: number[][] = [];
    for (let v = bent.positions.length / 3; v < solid.positions.length / 3; v++) {
      const q = transformPoint(T, solid.positions.subarray(3 * v, 3 * v + 3));
      if (Math.abs(q[2] + 20) < 1e-3) bottom.push([q[0], q[1]]);
    }
    expect(bottom.length).toBeGreaterThanOrEqual(64);
    const n = bottom.length;
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      expect(segsCross(bottom[i], bottom[(i + 1) % n], bottom[j], bottom[(j + 1) % n])).toBe(false);
    }
  });
});
