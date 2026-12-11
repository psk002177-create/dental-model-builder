import { fromFrame, toFrame } from './frame';
import { lib, type Manifold } from './manifold';
import { maxOf, minOf, transformPoint, type Frame, type IndexedMesh, type Vec3 } from './mesh';

export interface HingeParams {
  pinDia: number; holeClearance: number; knuckleOD: number; knuckleGap: number;
  offsetBehind: number; axisHeight: number; armThickness: number;
}
export const DEFAULT_HINGE: HingeParams = {
  pinDia: 2.0, holeClearance: 0.15, knuckleOD: 8, knuckleGap: 0.3, offsetBehind: 10, axisHeight: 0, armThickness: 4,
};
/** Width of each knuckle along the axis (mm). */
export const KNUCKLE_WIDTH = 6;

const mat = (T: { m: Float64Array }) => Array.from(T.m) as unknown as Parameters<Manifold['transform']>[0];

interface SideEnd { xMin: number; xMax: number; yEnd: number }
interface Layout { xc: number; axisY: number; zLower: number; zUpper: number; ends: { upper: SideEnd[]; lower: SideEnd[] } }

function framePts(m: IndexedMesh, frame: Frame): Vec3[] {
  const T = toFrame(frame);
  return Array.from({ length: m.positions.length / 3 }, (_, v) => transformPoint(T, m.positions.subarray(3 * v, 3 * v + 3)));
}

/** Distal end of each side (left: x < xc, right: x ≥ xc) of one arch: its most posterior y and x extent near it. */
function sideEnds(pts: Vec3[], xc: number): SideEnd[] {
  const out: SideEnd[] = [];
  for (const left of [true, false]) {
    const side = pts.filter((q) => (q[0] < xc) === left);
    if (!side.length) continue;
    const yEnd = minOf(side.map((q) => q[1]));
    const near = side.filter((q) => q[1] < yEnd + 3).map((q) => q[0]);
    out.push({ xMin: minOf(near), xMax: maxOf(near), yEnd });
  }
  return out;
}

function layout(upperBase: IndexedMesh, lowerBase: IndexedMesh, frame: Frame, p: HingeParams): Layout {
  const U = framePts(upperBase, frame), L = framePts(lowerBase, frame);
  const all = [...U, ...L];
  const yPost = minOf(all.map((q) => q[1]));
  const xs = all.map((q) => q[0]);
  const xc = (minOf(xs) + maxOf(xs)) / 2;
  return {
    xc,
    axisY: yPost - p.offsetBehind,
    zLower: minOf(L.map((q) => q[2])),
    zUpper: maxOf(U.map((q) => q[2])),
    ends: { upper: sideEnds(U, xc), lower: sideEnds(L, xc) },
  };
}

/** Hinge axis in world coordinates: through the arch's left-right centre, offsetBehind behind the most posterior point. */
export function hingeAxis(upperBase: IndexedMesh, lowerBase: IndexedMesh, frame: Frame, p: HingeParams): { point: Vec3; dir: Vec3 } {
  const l = layout(upperBase, lowerBase, frame, p);
  return { point: transformPoint(fromFrame(frame), [l.xc, l.axisY, p.axisHeight]), dir: frame.x };
}

/**
 * Printable hinge. Upper gets the two outer knuckles, lower the middle one. Each knuckle sits on a post rising
 * from its own model's floor (so the lower half of the knuckle is buried and nothing overhangs). Per model, the
 * posts stand on a floor-level crossbar behind the arch, and a leg runs from the crossbar forward into each of
 * that model's own distal ends (2mm overlap), so uneven or short scan ends stay attached.
 */
export function buildHinge(upperBase: IndexedMesh, lowerBase: IndexedMesh, frame: Frame, p: HingeParams): { upperPart: Manifold; lowerPart: Manifold } {
  const { Manifold } = lib();
  const l = layout(upperBase, lowerBase, frame, p);
  const R = p.knuckleOD / 2, kw = KNUCKLE_WIDTH, g = p.knuckleGap, zA = p.axisHeight;
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
  const knuckle = (x0: number, x1: number) =>
    Manifold.cylinder(x1 - x0, R, R, 48).rotate([0, 90, 0]).translate([x0, l.axisY, zA]);

  const mid: [number, number] = [l.xc - kw / 2, l.xc + kw / 2];
  const left: [number, number] = [mid[0] - g - kw, mid[0] - g];
  const right: [number, number] = [mid[1] + g, mid[1] + g + kw];

  const frameBars = (ends: SideEnd[], z0: number, z1: number) => {
    const x0 = Math.min(left[0], ...ends.map((e) => e.xMin)), x1 = Math.max(right[1], ...ends.map((e) => e.xMax));
    return [
      box(x0, x1, l.axisY - R, l.axisY + R, z0, z1),
      ...ends.map((e) => box(e.xMin, e.xMax, l.axisY - R, e.yEnd + 2, z0, z1)),
    ];
  };

  const lowerPart = Manifold.union([
    ...frameBars(l.ends.lower, l.zLower, l.zLower + p.armThickness),
    box(mid[0], mid[1], l.axisY - R, l.axisY + R, l.zLower, zA),
    knuckle(mid[0], mid[1]),
  ]);
  const upperPart = Manifold.union([
    ...frameBars(l.ends.upper, l.zUpper - p.armThickness, l.zUpper),
    box(left[0], left[1], l.axisY - R, l.axisY + R, zA, l.zUpper),
    box(right[0], right[1], l.axisY - R, l.axisY + R, zA, l.zUpper),
    knuckle(left[0], left[1]),
    knuckle(right[0], right[1]),
  ]);
  const r = (p.pinDia + p.holeClearance) / 2;
  const span = right[1] - left[0] + 4;
  const hole = Manifold.cylinder(span, r, r, 48).rotate([0, 90, 0]).translate([left[0] - 2, l.axisY, zA]);
  const F = mat(fromFrame(frame));
  return { upperPart: upperPart.subtract(hole).transform(F), lowerPart: lowerPart.subtract(hole).transform(F) };
}
