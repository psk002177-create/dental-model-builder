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
  // the model's bottom along the die axis: the sleeve stands on it as a closed column, and the post stops
  // short of it so the socket keeps a solid floor (the die rests there and can't drop through)
  let floorH = -Infinity;
  if (model) {
    floorH = Infinity;
    const P = model.positions, z = f.z;
    for (let i = 0; i < P.length; i += 3) floorH = Math.min(floorH, P[i] * z[0] + P[i + 1] * z[1] + P[i + 2] * z[2]);
  }
  // under the post: a small round key (raised on the die, sunk in the socket floor) that keeps the die from
  // shifting, and at least floorMm of solid floor under the key. A low base shortens the post (to 1mm at least).
  const { floorMm, keyDia, keyMm } = SAW;
  const below = 0.3 + keyMm + floorMm; // post bottom to model bottom
  const L = Math.max(1, Math.min(SAW.postMm, Number.isFinite(floorH) ? cut - below - floorH : SAW.postMm));
  const add = (a: Float64Array, x: number, m = 1) => a.map((r) => r * m + x);
  const ring = (r: number) => new Float64Array(K).fill(r);
  const pb = cut - L; // post bottom
  const post = fromManifold(toManifold(axialPrism(f, add(rFlat, 0, t), pb, rFlat, cut + 0.02))
    .add(toManifold(axialPrism(f, ring(keyDia / 2 * 0.7), pb - keyMm, ring(keyDia / 2), pb + 0.02))));
  const sockLow = toManifold(axialPrism(f, add(rFlat, cl, t), pb - 0.3, add(rFlat, cl), cut + 0.01));
  const sockKey = toManifold(axialPrism(f, ring(keyDia / 2 * 0.7 + cl), pb - keyMm - cl, ring(keyDia / 2 + cl), pb - 0.29));
  const sockUp = toManifold(axialPrism(f, add(rFull, cl), cut, add(rFull, cl), gMax + 5));
  const socket = fromManifold(sockLow.add(sockKey).add(sockUp));
  const sleeveBot = Number.isFinite(floorH) ? Math.min(floorH - 0.5, pb - 0.3 - w) : pb - 0.3 - w;
  const sleeve = axialPrism(f, add(rFlat, cl + w, t), sleeveBot, add(rFlat, cl + w), cut - 0.3);
  const n = f.z;
  const top = fromManifold(toManifold(die).trimByPlane(n, cut));
  return { top, post, socket, sleeve, axis: f.z };
}
