import { beforeAll, expect, it } from 'vitest';
import { synthArch } from '../fixtures/synth';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { fromManifold, getManifold, lib } from '../../src/geom/manifold';
import { bbox, type Arch, type IndexedMesh } from '../../src/geom/mesh';
import { layoutPlate, printPose, SATURN3_ULTRA } from '../../src/geom/layout';

beforeAll(async () => { await getManifold(); });

for (const arch of ['upper', 'lower'] as Arch[]) {
  it(`a ${arch} model is turned base-down onto the plate and centred`, async () => {
    const scan = synthArch({ arch });
    const p = { ...defaultParams(arch === 'upper' ? scan : null, arch === 'lower' ? scan : null), hinge: null };
    const m = (await buildModels(arch === 'upper' ? scan : null, arch === 'lower' ? scan : null, p))[arch]!;
    const up = arch === 'lower' ? p.frame.z : p.frame.z.map((x) => -x) as [number, number, number];
    const posed = printPose(m, up, p.frame.y);
    const b = bbox(posed);
    expect(b.min[2]).toBeCloseTo(0, 5);
    expect((b.min[0] + b.max[0]) / 2).toBeCloseTo(0, 3);
    expect((b.min[1] + b.max[1]) / 2).toBeCloseTo(0, 3);
    // the floor (open-bottom rim) lies on the plate
    let onPlate = 0;
    for (let i = 2; i < posed.positions.length; i += 3) if (posed.positions[i] < 1e-3) onPlate++;
    expect(onPlate).toBeGreaterThan(20);
  }, 120000);
}

const box = (x: number, y: number): IndexedMesh => fromManifold(lib().Manifold.cube([x, y, 10]));

it('pieces are laid out on the build plate without overlapping, and it says when they do not fit', () => {
  const two = layoutPlate([box(100, 60), box(100, 60)], SATURN3_ULTRA);
  expect(two.fits).toBe(true);
  const b = bbox(two.mesh);
  expect(b.max[0] - b.min[0]).toBeLessThanOrEqual(SATURN3_ULTRA.w);
  expect(b.max[1] - b.min[1]).toBeLessThanOrEqual(SATURN3_ULTRA.d);
  expect(b.min[2]).toBeCloseTo(0, 5);
  // the two boxes do not overlap: total footprint is at least two boxes wide
  expect(b.max[0] - b.min[0]).toBeGreaterThanOrEqual(200);
  expect(layoutPlate([box(100, 60), box(100, 60), box(100, 60)], SATURN3_ULTRA).fits).toBe(false);
});
