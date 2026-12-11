import type { Arch, IndexedMesh } from '../../src/geom/mesh';

export interface SynthOpts {
  arch: Arch;
  teeth?: number;
  radius?: number;
  /** approximate triangle count */
  tris?: number;
  /** gingiva depth below occlusal plane, mm (default 10) */
  depth?: number;
  /** add a buccal undercut wrinkle near the bottom edge */
  undercut?: boolean;
  /** cut the distal ends shorter by this arc length (mm), per side (left = -x) */
  shortenMm?: { left?: number; right?: number };
}

/**
 * Synthetic open U-shaped arch surface. Occlusal plane z=0, front at +y, left/right = x.
 * Lower teeth point +z with tops at z=-0.1; upper is the mirror (tops at z=+0.1).
 * Bottom edge is jagged (0..1mm). Normals point away from the tissue.
 */
export function synthArch(o: SynthOpts): IndexedMesh {
  const teeth = o.teeth ?? 14;
  const R = o.radius ?? 22;
  const depth = o.depth ?? 10;
  const tris = o.tris ?? 24000;
  const nT = Math.max(12, Math.round(Math.sqrt(tris / 2 / 3.3)));
  const nS = Math.max(24, Math.round(tris / 2 / nT));
  const w = 8;
  const th0 = -Math.PI / 2 * 1.1 + (o.shortenMm?.left ?? 0) / R;
  const th1 = Math.PI / 2 * 1.1 - (o.shortenMm?.right ?? 0) / R;
  const pos: number[] = [];
  for (let i = 0; i <= nS; i++) {
    const s = i / nS;
    const th = th0 + (th1 - th0) * s;
    const cx = R * Math.sin(th), cy = R * Math.cos(th);
    const nx = Math.sin(th), ny = Math.cos(th);
    const cusp = -0.1 - 0.6 * (1 - Math.cos(2 * Math.PI * teeth * s)) / 2;
    const jag = 0.5 + 0.5 * Math.sin(37 * s) * Math.cos(11 * s);
    const bottom = -depth + jag;
    for (let j = 0; j <= nT; j++) {
      const t = j / nT; // 0 = buccal bottom, 1 = lingual bottom
      let u: number, z: number;
      const topAt = (uu: number) => cusp - 1.5 * (2 * uu / w) ** 2;
      if (t < 0.3) {
        const k = t / 0.3;
        u = w / 2;
        z = bottom + (topAt(w / 2) - bottom) * k;
        if (o.undercut && k < 0.4) u += 1.5 * Math.sin(Math.PI * k / 0.4) * (0.5 + 0.5 * Math.sin(5 * th));
      } else if (t <= 0.7) {
        u = w / 2 - w * (t - 0.3) / 0.4;
        z = topAt(u);
      } else {
        const k = (t - 0.7) / 0.3;
        u = -w / 2;
        z = topAt(-w / 2) + (bottom - topAt(-w / 2)) * k;
      }
      const sign = o.arch === 'upper' ? -1 : 1;
      pos.push(cx + nx * u, cy + ny * u, sign * z);
    }
  }
  const idx: number[] = [];
  const row = nT + 1;
  for (let i = 0; i < nS; i++) {
    for (let j = 0; j < nT; j++) {
      const a = i * row + j, b = (i + 1) * row + j, c = a + 1, d = b + 1;
      if (o.arch === 'lower') idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Regular tetrahedron used by format tests. */
export const TETRA = {
  verts: [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]] as const,
  faces: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]] as const,
};
