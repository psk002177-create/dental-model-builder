import { fromFrame } from './frame';
import { inFrame } from './hollow';
import { fromManifold, lib, toManifold, type Manifold } from './manifold';
import { flipWinding, signedVolume, transformPoint, type Arch, type Frame, type IndexedMesh } from './mesh';

/** Text to engrave: outlines in mm (y up; outer edges counter-clockwise, holes clockwise) and engraving depth. */
export interface LabelParams { polys: number[][][]; depthMm: number }

/**
 * Outlines of the set pixels of a bitmap (row-major, y down), as polygons in y-up pixel units
 * (x = column, y = height - row). Outer edges run counter-clockwise, hole edges clockwise.
 * Pixels that only touch at a corner are kept apart.
 */
export function bitmapContours(mask: Uint8Array, w: number, h: number): number[][][] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] > 0;
  // directed boundary edges with the ink on the left, between lattice points (x, Y) with Y = h - row
  const W1 = w + 1;
  const key = (x: number, y: number) => y * W1 + x;
  const out = new Map<number, number[]>(); // start → list of ends
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const k = key(x0, y0), l = out.get(k);
    if (l) l.push(key(x1, y1)); else out.set(k, [key(x1, y1)]);
  };
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) {
    if (!on(x, r)) continue;
    const y0 = h - r - 1, y1 = h - r;
    if (!on(x, r + 1)) add(x, y0, x + 1, y0);         // bottom, going +x
    if (!on(x + 1, r)) add(x + 1, y0, x + 1, y1);     // right, going +y
    if (!on(x, r - 1)) add(x + 1, y1, x, y1);         // top, going -x
    if (!on(x - 1, r)) add(x, y1, x, y0);             // left, going -y
  }
  const polys: number[][][] = [];
  const xy = (k: number) => [k % W1, Math.floor(k / W1)];
  for (const [start] of out) {
    while (out.get(start)?.length) {
      const loop: number[][] = [];
      let cur = start, prev: number[] | null = null;
      for (;;) {
        const ends = out.get(cur);
        if (!ends || !ends.length) break;
        let pick = 0;
        if (ends.length > 1 && prev) {
          // at a corner shared by two diagonal pixels: take the right turn so they stay apart
          const [cx, cy] = xy(cur), dIn = [cx - prev[0], cy - prev[1]];
          pick = ends.findIndex((e) => { const [ex, ey] = xy(e); return dIn[0] * (ey - cy) - dIn[1] * (ex - cx) < 0; });
          if (pick < 0) pick = 0;
        }
        const next = ends.splice(pick, 1)[0];
        const p = xy(cur);
        loop.push(p);
        prev = p;
        cur = next;
        if (cur === start && !(out.get(start)?.length && loop.length < 2)) break;
      }
      // drop the points in the middle of straight runs
      const simple = loop.filter((p, i) => {
        const a = loop[(i - 1 + loop.length) % loop.length], b = loop[(i + 1) % loop.length];
        return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
      });
      if (simple.length >= 3) polys.push(simple);
    }
  }
  return polys;
}

const BOTTOM_GAP = 1; // mm between the floor and the bottom of the text

/**
 * A solid that engraves the label into the outer wall of the base at the front (labial) midline, depthMm deep,
 * reading upright for someone holding the model base-down and looking at its front. The text follows the wall's
 * curve. World coordinates; null when there is no text or no wall to put it on.
 */
export function labelCutter(solid: Manifold, frame: Frame, arch: Arch, label: LabelParams): Manifold | null {
  if (!label.polys.length) return null;
  const { CrossSection, Manifold } = lib();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of label.polys) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const W = x1 - x0, H = y1 - y0;
  const { mesh, floorZ, up } = inFrame(solid, frame, arch);
  const section = toManifold(mesh).slice(floorZ + up * (BOTTOM_GAP + H / 2)).toPolygons() as unknown as number[][][];
  if (!section.length) return null;
  const area = (p: number[][]) => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + (q[0] * r[1] - r[0] * q[1]) / 2; }, 0);
  let ring = section.reduce((a, p) => (Math.abs(area(p)) > Math.abs(area(a)) ? p : a));
  if (area(ring) < 0) ring = [...ring].reverse();
  const n = ring.length, cum = [0];
  for (let i = 0; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const total = cum[n];
  const at = (s: number) => {
    s = ((s % total) + total) % total;
    let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const a = ring[lo], b = ring[(lo + 1) % n], t = (s - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  };
  // front midline = the most anterior point of the outline
  let front = 0;
  for (let i = 1; i < n; i++) if (ring[i][1] > ring[front][1]) front = i;
  const s0 = cum[front];
  const OUT = 1.5; // the cutter starts this far outside the wall
  const text = Manifold.extrude(new CrossSection(label.polys as never), label.depthMm + OUT).refineToLength(0.4);
  const flat = fromManifold(text);
  const F = fromFrame(frame);
  const P = flat.positions, pos = new Float32Array(P.length);
  for (let v = 0; v < P.length / 3; v++) {
    const x = P[3 * v] - x0, y = P[3 * v + 1] - y0, e = P[3 * v + 2];
    // reading left to right = counter-clockwise round the lower outline at the front (clockwise for the upper, which is held flipped)
    const s = s0 + up * (x - W / 2);
    const p = at(s), pa = at(s - 0.5), pb = at(s + 0.5);
    const tl = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1;
    const nIn = [-(pb[1] - pa[1]) / tl, (pb[0] - pa[0]) / tl];
    const d = e - OUT;
    const q = transformPoint(F, [p[0] + nIn[0] * d, p[1] + nIn[1] * d, floorZ + up * (BOTTOM_GAP + y)]);
    pos.set(q, 3 * v);
  }
  let m: IndexedMesh = { positions: pos, indices: flat.indices };
  if (signedVolume(m) < 0) m = flipWinding(m);
  return toManifold(m);
}
