import { describe, expect, it } from 'vitest';
import { autoTrimLine, cutAlongTrim, geodesicFromBoundary, pathFromControlPoints } from '../../src/geom/trim';
import { fitOcclusalFrame } from '../../src/geom/frame';
import { vertexAdjacency, boundaryLoops, type Vec3 } from '../../src/geom/mesh';
import { synthArch } from '../fixtures/synth';

const up = synthArch({ arch: 'upper' }), lo = synthArch({ arch: 'lower' });
const frame = fitOcclusalFrame(up, lo);

describe('trim line', () => {
  it('auto trim line is closed and inset', () => {
    const t = autoTrimLine(lo, 1);
    const adj = vertexAdjacency(lo);
    const L = t.pathVerts;
    for (let i = 0; i < L.length; i++) expect(adj[L[i]]).toContain(L[(i + 1) % L.length]);
    const g = geodesicFromBoundary(lo);
    for (const v of L) { expect(g[v]).toBeGreaterThan(0.7); expect(g[v]).toBeLessThan(1.5); }
    expect(t.controlPoints.length).toBe(24);
  });

  it('manual points produce closed path', () => {
    const auto = autoTrimLine(lo, 2);
    const pts: Vec3[] = [0, 4, 8, 12, 16, 20].map((i) => auto.controlPoints[i]);
    const t = pathFromControlPoints(lo, pts);
    const adj = vertexAdjacency(lo);
    const L = t.pathVerts;
    for (let i = 0; i < L.length; i++) expect(adj[L[i]]).toContain(L[(i + 1) % L.length]);
    for (const p of pts) {
      const best = Math.min(...Array.from(L, (v) => Math.hypot(lo.positions[3 * v] - p[0], lo.positions[3 * v + 1] - p[1], lo.positions[3 * v + 2] - p[2])));
      expect(best).toBeLessThan(0.5);
    }
  });

  it('cut keeps teeth side untouched', () => {
    const t = autoTrimLine(lo, 1);
    const cut = cutAlongTrim(lo, t, frame, 'lower');
    const orig = new Set<string>();
    for (let v = 0; v < lo.positions.length / 3; v++) orig.add(`${lo.positions[3 * v]},${lo.positions[3 * v + 1]},${lo.positions[3 * v + 2]}`);
    for (let v = 0; v < cut.positions.length / 3; v++) expect(orig.has(`${cut.positions[3 * v]},${cut.positions[3 * v + 1]},${cut.positions[3 * v + 2]}`)).toBe(true);
    expect(boundaryLoops(cut).length).toBe(1);
    expect(boundaryLoops(cut)[0].length).toBe(t.pathVerts.length);
    // the teeth (top) survive
    let maxZ = -Infinity;
    for (let v = 0; v < cut.positions.length / 3; v++) maxZ = Math.max(maxZ, cut.positions[3 * v + 2]);
    expect(maxZ).toBeGreaterThan(-0.2);
  });

  it('cuts the upper arch from its occlusal side', () => {
    const cut = cutAlongTrim(up, autoTrimLine(up, 1), frame, 'upper');
    let minZ = Infinity;
    for (let v = 0; v < cut.positions.length / 3; v++) minZ = Math.min(minZ, cut.positions[3 * v + 2]);
    expect(minZ).toBeLessThan(0.2);
    expect(cut.indices.length).toBeGreaterThan(up.indices.length * 0.7);
  });
});
