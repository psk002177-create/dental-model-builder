import { beforeAll, describe, expect, it } from 'vitest';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { getManifold, toManifold, validateForPrint } from '../../src/geom/manifold';
import { fitOcclusalFrame, toFrame } from '../../src/geom/frame';
import { SurfaceQuery } from '../../src/geom/bvh';
import { transformPoint, type Arch, type IndexedMesh } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';
import { geodesicFromBoundary } from '../../src/geom/trim';

const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
let out: Partial<Record<Arch, IndexedMesh>>;
const steps: string[] = [];

beforeAll(async () => {
  await getManifold();
  const p = defaultParams(up, lo);
  out = await buildModels(up, lo, p, (s) => steps.push(s));
});

describe('pipeline', () => {
  it('end to end on synthetic arches', () => {
    expect(validateForPrint(toManifold(out.upper!)).ok).toBe(true);
    expect(validateForPrint(toManifold(out.lower!)).ok).toBe(true);
    expect(steps.length).toBeGreaterThan(3);
  });

  it('occlusion preserved', () => {
    const T = toFrame(fitOcclusalFrame(up, lo));
    for (const [arch, src] of [['upper', up], ['lower', lo]] as const) {
      const q = new SurfaceQuery(out[arch]!);
      let checked = 0;
      const g = geodesicFromBoundary(src);
      for (let v = 0; v < src.positions.length / 3; v += 7) {
        const p = src.positions.subarray(3 * v, 3 * v + 3);
        if (Math.abs(transformPoint(T, p)[2]) > 1 || g[v] < 1.5) continue; // teeth inside the trim line only
        expect(q.closest(p)!.distance).toBeLessThan(1e-4);
        checked++;
      }
      expect(checked).toBeGreaterThan(100);
    }
  });
});

describe('single arch', () => {
  it('builds a lower-only model without a hinge', async () => {
    const lower = synthArch({ arch: 'lower' });
    const p = defaultParams(null, lower);
    const r = await buildModels(null, lower, p);
    expect(r.upper).toBeUndefined();
    expect(validateForPrint(toManifold(r.lower!)).ok).toBe(true);
  });
  it('builds an upper-only model', async () => {
    const upper = synthArch({ arch: 'upper' });
    const r = await buildModels(upper, null, defaultParams(upper, null));
    expect(r.lower).toBeUndefined();
    expect(validateForPrint(toManifold(r.upper!)).ok).toBe(true);
  });
});

describe('no hinge', () => {
  it('both arches build without a hinge when none is asked for', async () => {
    const upper = synthArch({ arch: 'upper' }), lower = synthArch({ arch: 'lower' });
    const p = { ...defaultParams(upper, lower), hinge: null };
    const r = await buildModels(upper, lower, p);
    const T = toFrame(p.frame);
    const minY = (m: IndexedMesh) => { let y = Infinity; for (let v = 0; v < m.positions.length / 3; v++) y = Math.min(y, transformPoint(T, m.positions.subarray(3 * v, 3 * v + 3))[1]); return y; };
    for (const [a, src] of [['upper', upper], ['lower', lower]] as const) {
      expect(validateForPrint(toManifold(r[a]!)).ok).toBe(true);
      expect(minY(r[a]!)).toBeGreaterThan(minY(src) - 1); // nothing sticks out behind the model
    }
  }, 120000);
});

describe('ditch', () => {
  it('a margin on the lower arch is ditched in the printed model', async () => {
    const { marginLoop } = await import('../fixtures/margin');
    const lower = synthArch({ arch: 'lower' });
    const p = defaultParams(null, lower);
    const plain = (await buildModels(null, lower, p)).lower!;
    const { loop, dc } = marginLoop(lower);
    const ditched = (await buildModels(null, lower, { ...p, margins: [{ arch: 'lower', pathVerts: loop }], ditch: { widthMm: 1, depthMm: 0.8 } })).lower!;
    expect(validateForPrint(toManifold(ditched)).ok).toBe(true);
    // just below the margin the scanned gum surface is no longer on the model
    const r0 = Math.max(...Array.from(loop, dc));
    const qd = new SurfaceQuery(ditched), qp = new SurfaceQuery(plain);
    let n = 0, ok = 0;
    for (let v = 0; v < lower.positions.length / 3; v++) {
      const r = dc(v);
      if (r < r0 + 0.25 || r > r0 + 0.6) continue;
      const p3 = lower.positions.subarray(3 * v, 3 * v + 3);
      n++;
      // material is gone there: the nearest model surface is the ditch wall or floor, not the old gum
      if (qd.closest(p3)!.distance > 0.2 && qp.closest(p3)!.distance < 0.05) ok++;
    }
    expect(n).toBeGreaterThan(5);
    expect(ok / n).toBeGreaterThan(0.8);
  }, 120000);
});
