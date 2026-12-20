import { axialPrism, dieProfile, type DitchParams } from './ditch';
import { fromManifold, toManifold } from './manifold';
import type { IndexedMesh, Vec3 } from './mesh';

/** Removable (sawed) die settings: post length, taper (bottom / top radius), fit clearance, socket wall. */
export const SAW = { postMm: 8, taper: 0.85, clearanceMm: 0.1, wallMm: 2, floorMm: 1, keyDia: 2, keyMm: 0.8 };

/**
 * A die that lifts out of the model. Cut just below the ditch floor (where the die meets the gum, less the ditch
 * depth and 0.5mm); below the cut it becomes a tapered post with one flat side so it cannot turn. The model gets a
 * socket shaped like the post (plus clearance), wide enough above the cut for the die, and a solid sleeve around
 * the socket, standing on the model's bottom, so the socket is closed inside the hollow model.
 * top + post = the die piece; socket = taken out of the model; sleeve = added to the model (keep it inside the solid).
 */
export function removableDie(die: IndexedMesh, scan: IndexedMesh, up: Vec3, ditch: DitchParams, model?: IndexedMesh):
  { top: IndexedMesh; post: IndexedMesh; socket: IndexedMesh; sleeve: IndexedMesh; axis: Vec3 } | null {
  const f = dieProfile(die, scan, up, ditch.widthMm);
  if (!f) return null;
  const K = f.K;
  let gMin = Infinity, gMax = -Infinity;
  for (const x of f.g) { gMin = Math.min(gMin, x); gMax = Math.max(gMax, x); }
  const cut = gMin - (ditch.marginDepthMm ?? 0) - ditch.depthMm - 0.5;
  // widest outline of the die from the cut up to the gum: the socket must let all of it out
  const rFull = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    let r = 0;
    for (const t of f.at[k]) if (t.h >= cut && t.h <= gMax + 0.5) r = Math.max(r, t.r);
    rFull[k] = (r || f.rIn[k]) + 0.05;
  }
  // the post: same outline with one side cut flat (anti-rotation)
  const mean = rFull.reduce((a, b) => a + b, 0) / K, d = 0.8 * mean;
  const rFlat = rFull.map((r, k) => {
    const c = Math.cos(((k + 0.5) / K) * 2 * Math.PI - Math.PI);
    return c > 0 ? Math.min(r, d / c) : r;
  });
  const { taper: t, clearanceMm: cl, wallMm: w } = SAW;
  // the model's bottom, measured along the model's own up (the die axis may lean): the sleeve stands on it as a
  // closed column, and the post stops short of it so the socket keeps a solid floor
  const { floorMm, keyDia, keyMm } = SAW;
  const dotUp = (q: ArrayLike<number>, i = 0) => q[i] * up[0] + q[i + 1] * up[1] + q[i + 2] * up[2];
  let floorH = -Infinity;
  if (model) {
    floorH = Infinity;
    const P = model.positions;
    for (let i = 0; i < P.length; i += 3) floorH = Math.min(floorH, dotUp(P, i));
  }
  const add = (a: Float64Array, x: number, m = 1) => a.map((r) => r * m + x);
  const ring = (r: number) => new Float64Array(K).fill(r);
  // under the post: a small round key (raised on the die, sunk in the socket floor) that keeps the die from shifting
  const lowerSocket = (pb: number) => [
    axialPrism(f, add(rFlat, cl, t), pb - 0.3, add(rFlat, cl), cut + 0.01),
    axialPrism(f, ring(keyDia / 2 * 0.7 + cl), pb - keyMm - cl, ring(keyDia / 2 + cl), pb - 0.29),
  ];
  const lowest = (ms: IndexedMesh[]) => Math.min(...ms.map((m) => { let lo = Infinity; for (let i = 0; i < m.positions.length; i += 3) lo = Math.min(lo, dotUp(m.positions, i)); return lo; }));
  // a low base shortens the post (to 1mm at least) until the whole socket is floorMm above the bottom
  let L = SAW.postMm;
  if (Number.isFinite(floorH)) while (L > 1 && lowest(lowerSocket(cut - L)) < floorH + floorMm) L = Math.max(1, L - 0.25);
  const pb = cut - L; // post bottom
  const post = fromManifold(toManifold(axialPrism(f, add(rFlat, 0, t), pb, rFlat, cut + 0.02))
    .add(toManifold(axialPrism(f, ring(keyDia / 2 * 0.7), pb - keyMm, ring(keyDia / 2), pb + 0.02))));
  const [sl, sk] = lowerSocket(pb).map(toManifold);
  const sockUp = toManifold(axialPrism(f, add(rFull, cl), cut, add(rFull, cl), gMax + 5));
  const socket = fromManifold(sl.add(sk).add(sockUp));
  // the sleeve reaches below the bottom all round (clipped to the model later), even where the axis leans
  const lean = Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs(dotUp(f.z)) ** 2)));
  const reach = (Math.max(...rFlat) + cl + w) * lean / Math.max(0.2, Math.abs(dotUp(f.z)));
  const sleeveBot = Number.isFinite(floorH) ? Math.min(pb - 0.3 - w, pb - (dotUp(f.point(0, 0, pb)) - floorH) / Math.max(0.2, Math.abs(dotUp(f.z))) - reach - 0.5) : pb - 0.3 - w;
  const sleeve = axialPrism(f, add(rFlat, cl + w, t), sleeveBot, add(rFlat, cl + w), cut - 0.3);
  const n = f.z;
  const top = fromManifold(toManifold(die).trimByPlane(n, cut));
  return { top, post, socket, sleeve, axis: f.z };
}
