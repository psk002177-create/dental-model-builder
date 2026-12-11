import { expect, it } from 'vitest';
import { getManifold, toManifold } from '../../src/geom/manifold';
import { DEFAULT_HOLLOW, hollowOpenBottom } from '../../src/geom/hollow';
import { extrudeToBase } from '../../src/geom/base';
import { autoTrimLine, cutAlongTrim } from '../../src/geom/trim';
import { fitOcclusalFrame } from '../../src/geom/frame';
import { synthArch } from '../fixtures/synth';

it.skipIf(!process.env.SLOW)('@slow hollow of a 500k-triangle base finishes within 30s', async () => {
  await getManifold();
  const up = synthArch({ arch: 'upper', tris: 500000 }), lo = synthArch({ arch: 'lower', tris: 500000 });
  const t0 = performance.now();
  const frame = fitOcclusalFrame(up, lo);
  const solid = extrudeToBase(cutAlongTrim(lo, autoTrimLine(lo, 1), frame, 'lower'), frame, 'lower', 20);
  const t1 = performance.now();
  hollowOpenBottom(toManifold(solid), frame, 'lower', DEFAULT_HOLLOW);
  const t2 = performance.now();
  console.log(`prep ${((t1 - t0) / 1000).toFixed(1)}s hollow ${((t2 - t1) / 1000).toFixed(1)}s`);
  expect(t2 - t1).toBeLessThan(30000);
}, 300000);
