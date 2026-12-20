import { beforeAll, describe, expect, it } from 'vitest';
import { getManifold, lib, toManifold, fromManifold, validateForPrint } from '../../src/geom/manifold';
import { DEFAULT_HOLLOW, hollowOpenBottom, ventPlacements, subtractVents } from '../../src/geom/hollow';
import { extrudeToBase } from '../../src/geom/base';
import { autoTrimLine, cutAlongTrim } from '../../src/geom/trim';
import { fitOcclusalFrame, toFrame } from '../../src/geom/frame';
import { readMesh, writeBinaryStl } from '../../src/geom/io';
import { SurfaceQuery } from '../../src/geom/bvh';
import { transformPoint, type IndexedMesh } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';
import { isClosedOriented } from './helpers';
import { Ray, Vector3, DoubleSide } from 'three';

let solidMesh: IndexedMesh;
let frame: ReturnType<typeof fitOcclusalFrame>;
let result: IndexedMesh;

beforeAll(async () => {
  await getManifold();
  const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
  frame = fitOcclusalFrame(up, lo);
  solidMesh = extrudeToBase(cutAlongTrim(lo, autoTrimLine(lo, 1), frame, 'lower'), frame, 'lower', 20);
  result = fromManifold(hollowOpenBottom(toManifold(solidMesh), frame, 'lower', DEFAULT_HOLLOW));
});

describe('hollow', () => {
  it('hollow keeps minimum wall', () => {
    const T = toFrame(frame);
    // outer surface without the floor
    const keep: number[] = [];
    for (let t = 0; t < solidMesh.indices.length / 3; t++) {
      const zs = [0, 1, 2].map((k) => transformPoint(T, solidMesh.positions.subarray(3 * solidMesh.indices[3 * t + k], 3 * solidMesh.indices[3 * t + k] + 3))[2]);
      if (zs.every((z) => Math.abs(z + 20) < 1e-3)) continue;
      keep.push(solidMesh.indices[3 * t], solidMesh.indices[3 * t + 1], solidMesh.indices[3 * t + 2]);
    }
    const q = new SurfaceQuery({ positions: solidMesh.positions, indices: new Uint32Array(keep) });
    let inner = 0, minWall = Infinity;
    for (let v = 0; v < result.positions.length / 3; v++) {
      const p = result.positions.subarray(3 * v, 3 * v + 3);
      const z = transformPoint(T, p)[2];
      if (z < -19.5) continue; // floor rim / opening
      const d = q.closest(p)!.distance;
      if (d > 0.05) { inner++; minWall = Math.min(minWall, d); }
    }
    expect(inner).toBeGreaterThan(100);
    expect(minWall).toBeGreaterThanOrEqual(DEFAULT_HOLLOW.wall - 0.3);
  });

  it('bottom is open', async () => {
    const wasm = await getManifold();
    const m = toManifold(result).transform(Array.from(toFrame(frame).m) as any);
    // above the vent notches the wall is one closed ring around an open middle
    const polys = m.slice(-19.9 + DEFAULT_HOLLOW.ventDia).toPolygons();
    expect(polys.length).toBe(2);
    // at the floor the notches break the wall ring (that is where the resin runs out)
    expect(m.slice(-19.9).toPolygons().length).toBeGreaterThan(2);
    void wasm;
  });

  it('vent holes exist', () => {
    const vents = ventPlacements(toManifold(solidMesh), frame, 'lower', DEFAULT_HOLLOW);
    expect(vents.length).toBe(4);
    // one through each side (front, back, both ends), down at the floor edge so the resin runs out
    const dirs = new Set(vents.map((v) => v.axis.map((x) => Math.round(x)).join(',')));
    expect(dirs.size).toBe(4);
    const T = toFrame(frame);
    let floor = Infinity;
    for (let i = 0; i < solidMesh.positions.length; i += 3) floor = Math.min(floor, transformPoint(T, solidMesh.positions.subarray(i, i + 3))[2]);
    for (const v of vents) expect(transformPoint(T, v.center)[2] - floor).toBeLessThan(DEFAULT_HOLLOW.ventDia / 2);
    const q = new SurfaceQuery(result);
    for (const v of vents) {
      const start = new Vector3(...v.center).addScaledVector(new Vector3(...v.axis), -10);
      const hits = q.bvh.raycast(new Ray(start, new Vector3(...v.axis)), DoubleSide);
      const first = Math.min(...hits.map((h) => h.distance));
      // the ray must travel past the solid wall (10mm to center + wall) before hitting anything
      expect(first).toBeGreaterThan(10 + DEFAULT_HOLLOW.wall);
    }
  });

  it('output is printable', () => {
    expect(validateForPrint(toManifold(result)).ok).toBe(true);
    const back = readMesh(writeBinaryStl(result), 'r.stl');
    expect(isClosedOriented(back)).toBe(true);
  });
});

describe('subtractVents', () => {
  it('skips a vent that would cut the model into pieces and keeps the others', async () => {
    await getManifold();
    const { Manifold } = lib();
    // two blocks joined only by a low 1mm bridge at the floor
    const a = Manifold.cube([10, 10, 10]), b = Manifold.cube([10, 10, 10]).translate([14, 0, 0]);
    const bridge = Manifold.cube([8, 2, 1]).translate([8, 4, 0]);
    const solid = Manifold.union([a, b, bridge]);
    const cut = Manifold.cylinder(6, 1.5, 1.5, 24, true).rotate([90, 0, 0]).translate([12, 5, 0.5]); // through the bridge
    const ok = Manifold.cylinder(6, 1.5, 1.5, 24, true).rotate([0, 90, 0]).translate([0, 5, 0.5]); // notch in block a
    expect(solid.decompose().length).toBe(1);
    expect(solid.subtract(cut).decompose().length).toBe(2);
    const r = subtractVents(solid, [cut, ok]);
    expect(r.decompose().length).toBe(1);
    expect(r.volume()).toBeLessThan(solid.volume() - 1);
  });
});
