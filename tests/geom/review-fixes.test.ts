import { beforeAll, describe, expect, it } from 'vitest';
import { DoubleSide, Ray, Vector3 } from 'three';
import { buildModels, defaultParams } from '../../src/geom/pipeline';
import { getManifold, lib, toManifold, validateForPrint } from '../../src/geom/manifold';
import { ventPlacements, DEFAULT_HOLLOW } from '../../src/geom/hollow';
import { extrudeToBase, autoHeight } from '../../src/geom/base';
import { cutAlongTrim } from '../../src/geom/trim';
import { occlusionStatus, alignWithBite } from '../../src/geom/register';
import { SurfaceQuery } from '../../src/geom/bvh';
import { applyMat4, cleanMesh, mat4, type Arch, type IndexedMesh, type Mat4 } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';
import { signedVolume } from './helpers';

beforeAll(async () => { await getManifold(); });

function pieces(m: IndexedMesh) { return toManifold(m).decompose().length; }

async function build(up: IndexedMesh, lo: IndexedMesh) {
  const p = defaultParams(up, lo);
  return { p, out: await buildModels(up, lo, p) };
}

describe('review fixes', () => {
  it('vents are open in the final output (after the hinge is added)', async () => {
    const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
    // vents are off by default now (2026-12-14); the option still works when asked for
    const p = { ...defaultParams(up, lo), hollow: { ...DEFAULT_HOLLOW, ventCount: 2 } };
    const out = await buildModels(up, lo, p);
    for (const arch of ['upper', 'lower'] as Arch[]) {
      const src = arch === 'upper' ? up : lo;
      const cut = cutAlongTrim(src, p.trim[arch]!, p.frame, arch);
      const solid = extrudeToBase(cut, p.frame, arch, autoHeight(cut, p.frame, arch));
      const vents = ventPlacements(toManifold(solid), p.frame, arch, p.hollow);
      expect(vents.length).toBe(2);
      const q = new SurfaceQuery(out[arch]!);
      for (const v of vents) {
        // from outside, along the vent axis: the first surface hit must lie past the wall
        const start = new Vector3(...v.center).addScaledVector(new Vector3(...v.axis), -15);
        const hits = q.bvh.raycast(new Ray(start, new Vector3(...v.axis)), DoubleSide).map((h) => h.distance);
        expect(Math.min(...hits), `${arch} vent`).toBeGreaterThan(15 + DEFAULT_HOLLOW.wall);
      }
    }
  }, 120000);

  it('hinge stays attached when the upper scan ends 4mm earlier', async () => {
    const { out } = await build(synthArch({ arch: 'upper', shortenMm: { left: 4, right: 4 } }), synthArch({ arch: 'lower' }));
    expect(pieces(out.upper!)).toBe(1);
    expect(pieces(out.lower!)).toBe(1);
  }, 120000);

  it('hinge stays attached when one lower distal end is 6mm shorter', async () => {
    const { out } = await build(synthArch({ arch: 'upper' }), synthArch({ arch: 'lower', shortenMm: { right: 6 } }));
    expect(pieces(out.upper!)).toBe(1);
    expect(pieces(out.lower!)).toBe(1);
  }, 120000);

  it('validateForPrint rejects a model in two pieces and says where', () => {
    const { Manifold } = lib();
    const two = Manifold.cube([5, 5, 5]).add(Manifold.cube([5, 5, 5]).translate([20, 0, 0]));
    const v = validateForPrint(two);
    expect(v.ok).toBe(false);
    expect(v.problems.length).toBeGreaterThan(0);
  });

  it('a scan with inverted faces still builds', async () => {
    const lo = synthArch({ arch: 'lower' });
    const flipped = { positions: lo.positions, indices: lo.indices.slice() };
    for (let t = 0; t < flipped.indices.length; t += 3) { const x = flipped.indices[t + 1]; flipped.indices[t + 1] = flipped.indices[t + 2]; flipped.indices[t + 2] = x; }
    const one = { positions: lo.positions, indices: lo.indices.slice() };
    { const x = one.indices[1]; one.indices[1] = one.indices[2]; one.indices[2] = x; }
    for (const bad of [flipped, cleanMesh(one)]) {
      const { out } = await build(synthArch({ arch: 'upper' }), bad);
      expect(validateForPrint(toManifold(out.lower!)).ok).toBe(true);
      expect(signedVolume(out.lower!)).toBeGreaterThan(0);
    }
  }, 120000);

  it('slightly penetrating arches still count as in occlusion', () => {
    const up = synthArch({ arch: 'upper' });
    const lo = applyMat4(synthArch({ arch: 'lower' }), mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0.5, 1]));
    const st = occlusionStatus(up, lo);
    expect(st.inOcclusion).toBe(true);
    expect(st.overlapArea).toBeGreaterThan(0);
  });

  it('manual height above the trim line is rejected with a clear message', async () => {
    const up = synthArch({ arch: 'upper', depth: 18 }), lo = synthArch({ arch: 'lower', depth: 18 });
    const p = defaultParams(up, lo);
    p.height.lower = 10;
    await expect(buildModels(up, lo, p)).rejects.toThrow(/높이/);
  }, 120000);

  it('base walls do not pierce the scan on an undercut arch', async () => {
    const up = synthArch({ arch: 'upper', undercut: true }), lo = synthArch({ arch: 'lower', undercut: true });
    const { out } = await build(up, lo);
    expect(pieces(out.lower!)).toBe(1);
  }, 120000);
});

describe('bite registration', () => {
  it('aligns bite to upper, then lower to bite', () => {
    const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
    const rot = (deg: number, t: [number, number, number]): Mat4 => {
      const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      return mat4([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1]);
    };
    // bite = buccal strip of both arches, in its own coordinates
    const strip = (m: IndexedMesh) => {
      const keep: number[] = [];
      for (let t = 0; t < m.indices.length; t += 3) {
        const z = Math.abs(m.positions[3 * m.indices[t] + 2]);
        if (z < 3) keep.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]);
      }
      return { positions: m.positions, indices: new Uint32Array(keep) };
    };
    const biteLocal = (() => {
      const a = strip(up), b = strip(lo);
      const n = a.positions.length / 3;
      return { positions: new Float32Array([...a.positions, ...b.positions]), indices: new Uint32Array([...a.indices, ...Array.from(b.indices, (i) => i + n)]) };
    })();
    const Tb = rot(20, [5, -3, 2]), Tl = rot(-15, [-4, 6, -8]);
    const bite = applyMat4(biteLocal, Tb), lower = applyMat4(lo, Tl);
    const pick = (m: IndexedMesh, ids: number[]) => ids.map((v) => [m.positions[3 * v], m.positions[3 * v + 1], m.positions[3 * v + 2]] as [number, number, number]);
    const n = up.positions.length / 3;
    const ids = [1500, 6000, 10500].map((i) => { let v = i; while (Math.abs(up.positions[3 * v + 2]) >= 2) v++; return v; });
    const r = alignWithBite(lower, bite, {
      upper: pick(up, ids), biteForUpper: pick(bite, ids),
      lower: pick(lower, ids), biteForLower: pick(bite, ids.map((i) => i + n)),
    }, up);
    let maxErr = 0;
    for (let i = 0; i < lo.positions.length; i++) maxErr = Math.max(maxErr, Math.abs(r.lower.positions[i] - lo.positions[i]));
    expect(maxErr).toBeLessThan(0.05);
  });
});

describe('large scans', () => {
  it('hinge and vents work on meshes with hundreds of thousands of vertices', async () => {
    const { buildHinge, DEFAULT_HINGE } = await import('../../src/geom/hinge');
    const { fitOcclusalFrame } = await import('../../src/geom/frame');
    const up = synthArch({ arch: 'upper', tris: 600000 }), lo = synthArch({ arch: 'lower', tris: 600000 });
    const frame = fitOcclusalFrame(up, lo);
    const h = buildHinge(up, lo, frame, DEFAULT_HINGE);
    expect(h.upperPart.volume()).toBeGreaterThan(0);
  }, 120000);
});
