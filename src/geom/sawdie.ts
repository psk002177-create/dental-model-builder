import { axialPrism, dieProfile, type DitchParams } from './ditch';
import { fromManifold, toManifold } from './manifold';
import type { IndexedMesh, Vec3 } from './mesh';

/** Removable (sawed) die settings: post length, taper (bottom / top radius), fit clearance, socket wall. */
export const SAW = { postMm: 8, taper: 0.85, clearanceMm: 0.1, wallMm: 2 };

/**
 * A die that lifts out of the model. Cut just below the ditch floor (where the die meets the gum, less the ditch
 * depth and 0.5mm); below the cut it becomes a tapered post with one flat side so it cannot turn. The model gets a
 * socket shaped like the post (plus clearance), wide enough above the cut for the die, and a solid sleeve around
 * the socket so it stays closed inside the hollow model.
 * top + post = the die piece; socket = taken out of the model; sleeve = added to the model (keep it inside the solid).
 */
export function removableDie(die: IndexedMesh, scan: IndexedMesh, up: Vec3, ditch: DitchParams):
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
  const { postMm: L, taper: t, clearanceMm: cl, wallMm: w } = SAW;
  const add = (a: Float64Array, x: number, m = 1) => a.map((r) => r * m + x);
  const post = axialPrism(f, add(rFlat, 0, t), cut - L, rFlat, cut + 0.02);
  const sockLow = toManifold(axialPrism(f, add(rFlat, cl, t), cut - L - 0.3, add(rFlat, cl), cut + 0.01));
  const sockUp = toManifold(axialPrism(f, add(rFull, cl), cut, add(rFull, cl), gMax + 5));
  const socket = fromManifold(sockLow.add(sockUp));
  const sleeve = axialPrism(f, add(rFlat, cl + w, t), cut - L - 0.3 - w, add(rFlat, cl + w), cut - 0.3);
  const n = f.z;
  const top = fromManifold(toManifold(die).trimByPlane(n, cut));
  return { top, post, socket, sleeve, axis: f.z };
}
