import { it } from 'vitest';
import { getManifold } from '../../src/geom/manifold';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { synthArch } from '../fixtures/synth';
it.skipIf(!process.env.SLOW)('@slow full pipeline timing on 500k-triangle arches', async () => {
  await getManifold();
  const up = synthArch({ arch: 'upper', tris: 500000 }), lo = synthArch({ arch: 'lower', tris: 500000 });
  let t = performance.now();
  const p = defaultParams(up, lo);
  console.log('params', ((performance.now() - t) / 1000).toFixed(1)); t = performance.now();
  await buildModels(up, lo, p, (s) => { console.log(s, ((performance.now() - t) / 1000).toFixed(1)); t = performance.now(); });
}, 600000);
