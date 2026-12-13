import { beforeAll, expect, it } from 'vitest';
import { synthArch } from '../fixtures/synth';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { getManifold, toManifold, validateForPrint } from '../../src/geom/manifold';
import { bitmapContours } from '../../src/geom/label';

beforeAll(async () => { await getManifold(); });

it('text outlines are traced from a bitmap: outer edges counter-clockwise, holes clockwise', () => {
  // a 5x5 ring (one hole) in a 7x7 image, y down
  const w = 7, h = 7, m = new Uint8Array(w * h);
  for (let y = 1; y <= 5; y++) for (let x = 1; x <= 5; x++) m[y * w + x] = 1;
  m[3 * w + 3] = 0;
  const polys = bitmapContours(m, w, h);
  expect(polys).toHaveLength(2);
  const area = (p: number[][]) => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + (q[0] * r[1] - r[0] * q[1]) / 2; }, 0);
  const areas = polys.map(area).sort((a, b) => a - b);
  expect(areas[0]).toBeCloseTo(-1, 5); // hole, clockwise in y-up
  expect(areas[1]).toBeCloseTo(25, 5);
});

it('a label is engraved into the front wall of the base', async () => {
  const lower = synthArch({ arch: 'lower' });
  const p = { ...defaultParams(null, lower), hinge: null };
  const plain = (await buildModels(null, lower, p)).lower!;
  // a 10 x 3 mm bar as the "text"
  const label = { polys: [[[0, 0], [10, 0], [10, 3], [0, 3]]], depthMm: 0.5 };
  const out = (await buildModels(null, lower, { ...p, label })).lower!;
  expect(validateForPrint(toManifold(out)).ok).toBe(true);
  const removed = toManifold(plain).volume() - toManifold(out).volume();
  expect(removed).toBeGreaterThan(10);
  expect(removed).toBeLessThan(20);
}, 180000);
