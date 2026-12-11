import { SurfaceQuery } from './bvh';
import { symEigen } from './linalg';
import { mat4, type Frame, type IndexedMesh, type Mat4, type Vec3 } from './mesh';

const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function centroid(pts: Vec3[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
  return c;
}

function contactPoints(a: IndexedMesh, b: IndexedMesh, within: number): Vec3[] {
  const q = new SurfaceQuery(b);
  const out: Vec3[] = [];
  const P = a.positions;
  const stride = Math.max(1, Math.floor(P.length / 3 / 20000));
  for (let v = 0; v < P.length / 3; v += stride) {
    const p: Vec3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    if (q.closest(p, within)) out.push(p);
  }
  return out;
}

/**
 * Least-squares occlusal plane through the facing surfaces (vertices of each arch within 2mm of the other).
 * z → toward upper, y → anterior, x = y × z. origin = centroid of the fitted points.
 */
export function fitOcclusalFrame(upper: IndexedMesh, lower: IndexedMesh): Frame {
  let pts = [...contactPoints(upper, lower, 2), ...contactPoints(lower, upper, 2)];
  if (pts.length < 10) pts = [...contactPoints(upper, lower, 6), ...contactPoints(lower, upper, 6)];
  if (pts.length < 10) throw new Error('상악과 하악이 서로 너무 멀어 교합평면을 찾을 수 없습니다');
  const c = centroid(pts);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) C[r][s] += (p[r] - c[r]) * (p[s] - c[s]);
  const { values, vectors } = symEigen(C);
  const order = [0, 1, 2].sort((i, j) => values[i] - values[j]);
  const col = (i: number): Vec3 => [vectors[0][i], vectors[1][i], vectors[2][i]];
  let z = norm(col(order[0]));
  let y = norm(col(order[1])); // smaller in-plane spread = antero-posterior
  const xAxis = norm(col(order[2]));
  // z toward upper
  const up = centroid(sampleVerts(upper));
  if (dot([up[0] - c[0], up[1] - c[1], up[2] - c[2]], z) < 0) z = [-z[0], -z[1], -z[2]];
  // anterior = where the arch is narrow: |x| decreases as y increases
  let cov = 0;
  for (const p of pts) {
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    cov += dot(d, y) * Math.abs(dot(d, xAxis));
  }
  if (cov > 0) y = [-y[0], -y[1], -y[2]];
  const x = norm(cross(y, z));
  y = norm(cross(z, x));
  return { origin: c, x, y, z };
}

function sampleVerts(m: IndexedMesh): Vec3[] {
  const out: Vec3[] = [];
  const P = m.positions;
  const stride = Math.max(1, Math.floor(P.length / 3 / 5000));
  for (let v = 0; v < P.length / 3; v += stride) out.push([P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
  return out;
}

function rotate(v: Vec3, axis: Vec3, deg: number): Vec3 {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const k = norm(axis), kv = cross(k, v), kd = dot(k, v);
  return [0, 1, 2].map((i) => v[i] * c + kv[i] * s + k[i] * kd * (1 - c)) as Vec3;
}

/** roll = rotation about anterior axis (y), pitch = rotation about left-right axis (x). */
export function tiltFrame(f: Frame, rollDeg: number, pitchDeg: number): Frame {
  let { x, y, z } = f;
  x = rotate(x, f.y, rollDeg); z = rotate(z, f.y, rollDeg);
  y = rotate(y, x, pitchDeg); z = rotate(z, x, pitchDeg);
  return { origin: f.origin, x, y, z };
}

/** world → frame coordinates */
export function toFrame(f: Frame): Mat4 {
  const { x, y, z, origin: o } = f;
  return mat4([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, o), -dot(y, o), -dot(z, o), 1]);
}

/** frame → world coordinates */
export function fromFrame(f: Frame): Mat4 {
  const { x, y, z, origin: o } = f;
  return mat4([...x, 0, ...y, 0, ...z, 0, ...o, 1]);
}
