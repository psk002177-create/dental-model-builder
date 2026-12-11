import { beforeAll, describe, expect, it } from 'vitest';
import { DoubleSide, Ray, Vector3 } from 'three';
import { buildHinge, DEFAULT_HINGE, hingeAxis } from '../../src/geom/hinge';
import { fromManifold, getManifold, type Manifold } from '../../src/geom/manifold';
import { extrudeToBase } from '../../src/geom/base';
import { autoTrimLine, cutAlongTrim } from '../../src/geom/trim';
import { fitOcclusalFrame, toFrame } from '../../src/geom/frame';
import { SurfaceQuery } from '../../src/geom/bvh';
import { transformPoint, type Frame, type IndexedMesh, type Vec3 } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';

let frame: Frame, upperBase: IndexedMesh, lowerBase: IndexedMesh, parts: { upperPart: Manifold; lowerPart: Manifold };

beforeAll(async () => {
  await getManifold();
  const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
  frame = fitOcclusalFrame(up, lo);
  upperBase = extrudeToBase(cutAlongTrim(up, autoTrimLine(up, 1), frame, 'upper'), frame, 'upper', 18);
  lowerBase = extrudeToBase(cutAlongTrim(lo, autoTrimLine(lo, 1), frame, 'lower'), frame, 'lower', 20);
  parts = buildHinge(upperBase, lowerBase, frame, DEFAULT_HINGE);
});

function hitsAlong(m: IndexedMesh, origin: Vec3, dir: Vec3): number[] {
  const q = new SurfaceQuery(m);
  return q.bvh.raycast(new Ray(new Vector3(...origin), new Vector3(...dir)), DoubleSide).map((h) => h.distance).sort((a, b) => a - b);
}

describe('hinge', () => {
  it('hinge parts do not collide', () => {
    expect(parts.upperPart.intersect(parts.lowerPart).volume()).toBeLessThan(1e-6);
    expect(parts.upperPart.volume()).toBeGreaterThan(0);
    expect(parts.lowerPart.volume()).toBeGreaterThan(0);
  });

  it('pin hole is coaxial', () => {
    const ax = hingeAxis(upperBase, lowerBase, frame, DEFAULT_HINGE);
    const both = fromManifold(parts.upperPart.add(parts.lowerPart));
    const start = ax.point.map((v, i) => v - 40 * ax.dir[i]) as Vec3;
    const r = (DEFAULT_HINGE.pinDia + DEFAULT_HINGE.holeClearance) / 2;
    const off = (d: number) => start.map((v, i) => v + d * frame.z[i]) as Vec3;
    expect(hitsAlong(both, start, ax.dir).length).toBe(0);
    expect(hitsAlong(both, off(r - 0.05), ax.dir).length).toBe(0);
    expect(hitsAlong(both, off(-(r - 0.05)), ax.dir).length).toBe(0);
    expect(hitsAlong(both, off(r + 0.1), ax.dir).length).toBeGreaterThan(0);
  });

  it('respects gap', () => {
    const ax = hingeAxis(upperBase, lowerBase, frame, DEFAULT_HINGE);
    const r = (DEFAULT_HINGE.pinDia + DEFAULT_HINGE.holeClearance) / 2;
    const start = ax.point.map((v, i) => v - 40 * ax.dir[i] + (r + 1) * frame.z[i]) as Vec3;
    const u = hitsAlong(fromManifold(parts.upperPart), start, ax.dir);
    const l = hitsAlong(fromManifold(parts.lowerPart), start, ax.dir);
    // lower knuckle sits between the two upper knuckles
    expect(l.length).toBe(2);
    const gapLeft = l[0] - Math.max(...u.filter((d) => d < l[0]));
    const gapRight = Math.min(...u.filter((d) => d > l[1])) - l[1];
    expect(gapLeft).toBeCloseTo(DEFAULT_HINGE.knuckleGap, 2);
    expect(gapRight).toBeCloseTo(DEFAULT_HINGE.knuckleGap, 2);
  });

  it('no steep overhangs', () => {
    const T = toFrame(frame);
    const ax = hingeAxis(upperBase, lowerBase, frame, DEFAULT_HINGE);
    const axF = transformPoint(T, ax.point);
    const r = (DEFAULT_HINGE.pinDia + DEFAULT_HINGE.holeClearance) / 2;
    for (const [part, down] of [[parts.lowerPart, -1], [parts.upperPart, 1]] as const) {
      const m = fromManifold(part);
      let floor = down === -1 ? Infinity : -Infinity;
      const F = (v: number) => transformPoint(T, m.positions.subarray(3 * v, 3 * v + 3));
      for (let v = 0; v < m.positions.length / 3; v++) floor = down === -1 ? Math.min(floor, F(v)[2]) : Math.max(floor, F(v)[2]);
      let bad = 0;
      for (let t = 0; t < m.indices.length / 3; t++) {
        const [a, b, c] = [0, 1, 2].map((k) => F(m.indices[3 * t + k]));
        const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
        const area = Math.hypot(...n) / 2;
        if (area < 1e-9) continue;
        const cosDown = (n[2] * down) / (2 * area);
        const onFloor = [a, b, c].every((p) => Math.abs(p[2] - floor) < 1e-3);
        const inHole = [a, b, c].every((p) => Math.hypot(p[1] - axF[1], p[2] - axF[2]) < r + 0.01);
        if (cosDown > Math.cos(Math.PI / 4) + 1e-6 && !onFloor && !inHole) bad += area;
      }
      expect(bad).toBe(0);
    }
  });
});
