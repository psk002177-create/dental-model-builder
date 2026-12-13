import { DoubleSide, Ray, Vector3 } from 'three';
import { SurfaceQuery } from './bvh';
import { fromFrame, toFrame } from './frame';
import { fromManifold, lib, type Manifold } from './manifold';
import { minOf, maxOf, transformPoint, type Arch, type Frame, type IndexedMesh, type Vec3 } from './mesh';

export interface HollowParams { wall: number; ventCount: number; ventDia: number }
/** no vents: the user does not want them (2026-12-14); the bottom is open anyway */
export const DEFAULT_HOLLOW: HollowParams = { wall: 2, ventCount: 0, ventDia: 2 };

const GRID = 0.3;
const BELOW = 1.5; // how far the cavity is pushed past the floor to open it

const mat = (T: { m: Float64Array }) => Array.from(T.m) as unknown as Parameters<Manifold['transform']>[0];

interface FrameModel { mesh: IndexedMesh; floorZ: number; up: 1 | -1 }

export function inFrame(solid: Manifold, frame: Frame, arch: Arch): FrameModel {
  const mesh = fromManifold(solid.transform(mat(toFrame(frame))));
  let mn = Infinity, mx = -Infinity;
  for (let i = 2; i < mesh.positions.length; i += 3) { mn = Math.min(mn, mesh.positions[i]); mx = Math.max(mx, mesh.positions[i]); }
  return arch === 'lower' ? { mesh, floorZ: mn, up: 1 } : { mesh, floorZ: mx, up: -1 };
}

/**
 * Vent positions: one per side (left/right), through the buccal (outer side) wall in the posterior region,
 * 6mm in front of that side's distal end, ventDia above the floor. Axis points inward (toward the midline).
 */
export function ventPlacements(solid: Manifold, frame: Frame, arch: Arch, p: HollowParams): { center: Vec3; axis: Vec3 }[] {
  const { mesh, floorZ, up } = inFrame(solid, frame, arch);
  const F = fromFrame(frame);
  const floor: Vec3[] = [];
  for (let v = 0; v < mesh.positions.length / 3; v++) {
    const q = mesh.positions.subarray(3 * v, 3 * v + 3);
    if (Math.abs(q[2] - floorZ) < 1e-3) floor.push([q[0], q[1], q[2]]);
  }
  if (!floor.length) return [];
  const xs = floor.map((q) => q[0]);
  const xc = (minOf(xs) + maxOf(xs)) / 2;
  const out: { center: Vec3; axis: Vec3 }[] = [];
  for (const side of [-1, 1].slice(0, Math.min(2, p.ventCount))) {
    const pts = floor.filter((q) => (q[0] - xc) * side > 0);
    if (!pts.length) continue;
    const yEnd = minOf(pts.map((q) => q[1]));
    let band = pts.filter((q) => Math.abs(q[1] - (yEnd + 6)) < 1);
    if (!band.length) band = pts;
    const outer = band.reduce((a, q) => ((q[0] - xc) * side > (a[0] - xc) * side ? q : a));
    const axis: Vec3 = [-side * frame.x[0], -side * frame.x[1], -side * frame.x[2]];
    out.push({ center: transformPoint(F, [outer[0], outer[1], floorZ + up * p.ventDia]), axis });
  }
  return out;
}

/** Cylinders that cut the vents (world coordinates), or null when there are none. */
export function ventCutter(solid: Manifold, frame: Frame, arch: Arch, p: HollowParams): Manifold | null {
  const { Manifold } = lib();
  const T = toFrame(frame);
  const len = 2 * p.wall + 4;
  const cyls = ventPlacements(solid, frame, arch, p).map((v) => {
    const c = transformPoint(T, v.center);
    return Manifold.cylinder(len, p.ventDia / 2, p.ventDia / 2, 24, true).rotate([0, 90, 0]).translate(c);
  });
  return cyls.length ? Manifold.union(cyls).transform(mat(fromFrame(frame))) : null;
}

/**
 * Hollow with an open bottom. The cavity is every point inside the model that is at least `wall` away
 * from the model surface excluding the floor, computed as a level set on a 0.3mm grid in the occlusal frame.
 * Excluding the floor makes the cavity run through it (open bottom). Vents are horizontal cylinders.
 */
export function hollowOpenBottom(solid: Manifold, frame: Frame, arch: Arch, p: HollowParams): Manifold {
  const { Manifold } = lib();
  const { mesh, floorZ, up } = inFrame(solid, frame, arch);
  const P = mesh.positions, I = mesh.indices;
  const walls: number[] = [];
  for (let t = 0; t < I.length / 3; t++) {
    const onFloor = [0, 1, 2].every((k) => Math.abs(P[3 * I[3 * t + k] + 2] - floorZ) < 1e-4);
    if (!onFloor) walls.push(I[3 * t], I[3 * t + 1], I[3 * t + 2]);
  }
  const wallQ = new SurfaceQuery({ positions: P, indices: new Uint32Array(walls) });
  const fullQ = new SurfaceQuery(mesh);

  // inside/outside by ray parity, one vertical ray per grid column
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]);
    z0 = Math.min(z0, P[i + 2]); z1 = Math.max(z1, P[i + 2]);
  }
  const nx = Math.ceil((x1 - x0) / GRID) + 1, ny = Math.ceil((y1 - y0) / GRID) + 1;
  const cols: Float64Array[] = new Array(nx * ny);
  const ray = new Ray(), dir = new Vector3(0, 0, -1);
  const jitter = GRID * 0.01379;
  for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
    ray.set(new Vector3(x0 + ix * GRID + jitter, y0 + iy * GRID + jitter * 0.7, z1 + 1), dir);
    const hits = fullQ.bvh.raycast(ray, DoubleSide).map((h) => h.point.z).sort((a, b) => b - a);
    cols[ix * ny + iy] = Float64Array.from(hits);
  }
  const insideAt = (x: number, y: number, z: number) => {
    const ix = Math.round((x - x0) / GRID), iy = Math.round((y - y0) / GRID);
    if (ix < 0 || iy < 0 || ix >= nx || iy >= ny) return false;
    const c = cols[ix * ny + iy];
    let above = 0;
    for (let k = 0; k < c.length && c[k] > z; k++) above++;
    return (above & 1) === 1;
  };
  const beyondFloor = (z: number) => (z - floorZ) * up < 0;
  const inside = (x: number, y: number, z: number) =>
    beyondFloor(z) ? (floorZ - z) * up <= BELOW && insideAt(x, y, floorZ + up * 0.05) : insideAt(x, y, z);

  const far = p.wall + 1;
  const sdf = (q: readonly number[] | Float64Array) => {
    if (!inside(q[0], q[1], q[2])) return -1;
    const h = wallQ.closest(q, far);
    return h ? h.distance : far;
  };
  const zLo = up === 1 ? floorZ - BELOW - GRID : z0 - GRID;
  const zHi = up === 1 ? z1 + GRID : floorZ + BELOW + GRID;
  const cavity = Manifold.levelSet(sdf as never, { min: [x0 - GRID, y0 - GRID, zLo], max: [x1 + GRID, y1 + GRID, zHi] }, GRID, p.wall);

  const vents = ventCutter(solid, frame, arch, p);
  const hollowed = solid.subtract(cavity.transform(mat(fromFrame(frame))));
  return vents ? hollowed.subtract(vents) : hollowed;
}
