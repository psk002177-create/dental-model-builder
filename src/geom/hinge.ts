import { fromFrame, toFrame } from './frame';
import { lib, type Manifold } from './manifold';
import { transformPoint, type Frame, type IndexedMesh, type Vec3 } from './mesh';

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

interface Layout { xc: number; axisY: number; yPost: number; zLower: number; zUpper: number; xL: number; xR: number }

function layout(upperBase: IndexedMesh, lowerBase: IndexedMesh, frame: Frame, p: HingeParams): Layout {
  const T = toFrame(frame);
  const pts = (m: IndexedMesh) => Array.from({ length: m.positions.length / 3 }, (_, v) => transformPoint(T, m.positions.subarray(3 * v, 3 * v + 3)));
  const U = pts(upperBase), L = pts(lowerBase);
  const all = [...U, ...L];
  const yPost = Math.min(...all.map((q) => q[1]));
  const xs = all.map((q) => q[0]);
  const back = all.filter((q) => q[1] < yPost + 3);
  return {
    xc: (Math.min(...xs) + Math.max(...xs)) / 2,
    axisY: yPost - p.offsetBehind,
    yPost,
    zLower: Math.min(...L.map((q) => q[2])),
    zUpper: Math.max(...U.map((q) => q[2])),
    xL: Math.min(...back.map((q) => q[0])),
    xR: Math.max(...back.map((q) => q[0])),
  };
}

/** Hinge axis in world coordinates: through the arch's left-right centre, offsetBehind behind the most posterior point. */
export function hingeAxis(upperBase: IndexedMesh, lowerBase: IndexedMesh, frame: Frame, p: HingeParams): { point: Vec3; dir: Vec3 } {
  const l = layout(upperBase, lowerBase, frame, p);
  return { point: transformPoint(fromFrame(frame), [l.xc, l.axisY, p.axisHeight]), dir: frame.x };
}

/**
 * Printable hinge. Upper gets the two outer knuckles, lower the middle one. Each knuckle sits on a post rising
 * from its own model's floor (so the lower half of the knuckle is buried and nothing overhangs), and the posts
 * stand on a floor-level bar that runs across the back of the arch and overlaps both distal ends by 2mm.
 */
export function buildHinge(upperBase: IndexedMesh, lowerBase: IndexedMesh, frame: Frame, p: HingeParams): { upperPart: Manifold; lowerPart: Manifold } {
  const { Manifold } = lib();
  const l = layout(upperBase, lowerBase, frame, p);
  const R = p.knuckleOD / 2, kw = KNUCKLE_WIDTH, g = p.knuckleGap, zA = p.axisHeight;
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
  const knuckle = (x0: number, x1: number) =>
    Manifold.cylinder(x1 - x0, R, R, 48).rotate([0, 90, 0]).translate([x0, l.axisY, zA]);
  const bar = (z0: number, z1: number) => box(l.xL, l.xR, l.axisY - R, l.yPost + 2, z0, z1);

  const mid: [number, number] = [l.xc - kw / 2, l.xc + kw / 2];
  const left: [number, number] = [mid[0] - g - kw, mid[0] - g];
  const right: [number, number] = [mid[1] + g, mid[1] + g + kw];

  const lowerPart = Manifold.union([
    bar(l.zLower, l.zLower + p.armThickness),
    box(mid[0], mid[1], l.axisY - R, l.axisY + R, l.zLower, zA),
    knuckle(mid[0], mid[1]),
  ]);
  const upperPart = Manifold.union([
    bar(l.zUpper - p.armThickness, l.zUpper),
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
