import { toFrame } from './frame';
import { boundaryLoops, compact, outerLoop, transformPoint, vertexAdjacency, type Arch, type Frame, type IndexedMesh, type Vec3 } from './mesh';

/** A closed trim loop on the mesh. pathVerts = ordered vertex indices, consecutive ones share an edge. */
export interface TrimLine { controlPoints: Vec3[]; pathVerts: Uint32Array }

const dist = (P: Float32Array, a: number, b: number) =>
  Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);

/** Binary-heap Dijkstra over the vertex graph. */
export function dijkstra(m: IndexedMesh, adj: Uint32Array[], sources: number[], target = -1): { d: Float64Array; prev: Int32Array } {
  const n = adj.length;
  const d = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap: [number, number][] = [];
  const push = (x: [number, number]) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]]; i = s;
      }
    }
    return top;
  };
  for (const s of sources) { d[s] = 0; push([0, s]); }
  while (heap.length) {
    const [dv, v] = pop();
    if (dv > d[v]) continue;
    if (v === target) break;
    for (const u of adj[v]) {
      const nd = dv + dist(m.positions, v, u);
      if (nd < d[u]) { d[u] = nd; prev[u] = v; push([nd, u]); }
    }
  }
  return { d, prev };
}

/** Geodesic (edge-graph) distance from the mesh's boundary, per vertex. */
export function geodesicFromBoundary(m: IndexedMesh): Float64Array {
  const sources = boundaryLoops(m).flatMap((l) => Array.from(l));
  return dijkstra(m, vertexAdjacency(m), sources).d;
}

function sampleControlPoints(m: IndexedMesh, path: Uint32Array, n: number): Vec3[] {
  const P = m.positions;
  const cum = [0];
  for (let i = 1; i <= path.length; i++) cum.push(cum[i - 1] + dist(P, path[i - 1], path[i % path.length]));
  const total = cum[path.length];
  const out: Vec3[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const target = (total * k) / n;
    while (cum[j + 1] < target) j++;
    const v = path[j];
    out.push([P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
  }
  return out;
}

/** Keep triangles whose vertices are all ≥ inset from the boundary; the boundary of that region is the trim path. */
export function autoTrimLine(m: IndexedMesh, insetMm = 1): TrimLine {
  const g = geodesicFromBoundary(m);
  const keep: number[] = [];
  const I = m.indices;
  for (let t = 0; t < I.length / 3; t++) {
    if (g[I[3 * t]] >= insetMm && g[I[3 * t + 1]] >= insetMm && g[I[3 * t + 2]] >= insetMm) keep.push(I[3 * t], I[3 * t + 1], I[3 * t + 2]);
  }
  // the outer edge of the kept region (a hole in the scan leaves a shorter inner loop that must not win)
  const pathVerts = outerLoop({ positions: m.positions, indices: new Uint32Array(keep) });
  if (!pathVerts) throw new Error('자동 다듬는 선을 만들 수 없습니다');
  return { pathVerts, controlPoints: sampleControlPoints(m, pathVerts, 24) };
}

function nearestVertex(m: IndexedMesh, p: Vec3): number {
  const P = m.positions;
  let best = 0, bd = Infinity;
  for (let v = 0; v < P.length / 3; v++) {
    const d = (P[3 * v] - p[0]) ** 2 + (P[3 * v + 1] - p[1]) ** 2 + (P[3 * v + 2] - p[2]) ** 2;
    if (d < bd) { bd = d; best = v; }
  }
  return best;
}

/** Snap control points to vertices and join consecutive ones by shortest edge paths into a closed loop. */
export function pathFromControlPoints(m: IndexedMesh, pts: Vec3[]): TrimLine {
  if (pts.length < 3) throw new Error('점을 3개 이상 찍어주세요');
  const adj = vertexAdjacency(m);
  const snapped = pts.map((p) => nearestVertex(m, p));
  const path: number[] = [];
  for (let i = 0; i < snapped.length; i++) {
    const a = snapped[i], b = snapped[(i + 1) % snapped.length];
    if (a === b) continue;
    const { prev } = dijkstra(m, adj, [a], b);
    const seg: number[] = [];
    for (let v = b; v !== a && v >= 0; v = prev[v]) seg.push(v);
    seg.push(a);
    seg.reverse();
    path.push(...seg.slice(0, -1)); // b is the start of the next segment
  }
  // drop immediate back-and-forth duplicates (a,b,a → a)
  const clean: number[] = [];
  for (const v of path) {
    if (clean.length >= 2 && clean[clean.length - 2] === v) { clean.pop(); continue; }
    if (clean[clean.length - 1] !== v) clean.push(v);
  }
  return { controlPoints: pts.slice(), pathVerts: Uint32Array.from(clean) };
}

/**
 * Keep the part of the mesh enclosed by the trim loop on the teeth side.
 * Splits triangles into regions separated by the loop's edges and keeps the region whose mean
 * frame z is most occlusal (lower: highest, upper: lowest). Vertex positions are copied exactly.
 */
export function cutAlongTrim(m: IndexedMesh, t: TrimLine, frame: Frame, arch: Arch): IndexedMesh {
  const T = toFrame(frame);
  const P = m.positions, I = m.indices;
  const nt = I.length / 3;
  const sign = arch === 'lower' ? 1 : -1;
  const vz = new Float64Array(P.length / 3);
  for (let v = 0; v < vz.length; v++) vz[v] = transformPoint(T, P.subarray(3 * v, 3 * v + 3))[2] * sign;
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const wall = new Set<string>();
  const L = t.pathVerts;
  for (let i = 0; i < L.length; i++) wall.add(key(L[i], L[(i + 1) % L.length]));
  const edgeTris = new Map<string, number[]>();
  for (let tr = 0; tr < nt; tr++) for (let k = 0; k < 3; k++) {
    const kk = key(I[3 * tr + k], I[3 * tr + (k + 1) % 3]);
    const l = edgeTris.get(kk);
    if (l) l.push(tr); else edgeTris.set(kk, [tr]);
  }
  const region = new Int32Array(nt).fill(-1);
  const score: { sum: number; n: number }[] = [];
  for (let s0 = 0; s0 < nt; s0++) {
    if (region[s0] >= 0) continue;
    const id = score.length;
    const acc = { sum: 0, n: 0 };
    region[s0] = id;
    const stack = [s0];
    while (stack.length) {
      const tr = stack.pop()!;
      acc.sum += vz[I[3 * tr]] + vz[I[3 * tr + 1]] + vz[I[3 * tr + 2]]; acc.n += 3;
      for (let k = 0; k < 3; k++) {
        const kk = key(I[3 * tr + k], I[3 * tr + (k + 1) % 3]);
        if (wall.has(kk)) continue;
        for (const u of edgeTris.get(kk)!) if (region[u] < 0) { region[u] = id; stack.push(u); }
      }
    }
    score.push(acc);
  }
  // ignore slivers (<5% of triangles) so a tiny pocket can't win
  let best = -1, bestZ = -Infinity;
  const counts = new Array(score.length).fill(0);
  for (let tr = 0; tr < nt; tr++) counts[region[tr]]++;
  score.forEach((s, id) => {
    const z = s.sum / s.n;
    if (counts[id] >= 0.05 * nt && z > bestZ) { bestZ = z; best = id; }
  });
  const out: number[] = [];
  for (let tr = 0; tr < nt; tr++) if (region[tr] === best) out.push(I[3 * tr], I[3 * tr + 1], I[3 * tr + 2]);
  return compact(P, out);
}
