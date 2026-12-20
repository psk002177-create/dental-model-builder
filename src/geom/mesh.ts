export interface IndexedMesh { positions: Float32Array; indices: Uint32Array; }
export type Vec3 = [number, number, number];
/** column-major 4x4 */
export interface Mat4 { m: Float64Array }
/** z = occlusal plane normal (toward upper arch = +) */
export interface Frame { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 }
export type Arch = 'upper' | 'lower';

export const vertexCount = (m: IndexedMesh) => m.positions.length / 3;
export const triCount = (m: IndexedMesh) => m.indices.length / 3;

const ekey = (a: number, b: number) => (a < b ? a * 0x100000000 + b : b * 0x100000000 + a);

/** Merge coincident vertices (spatial hash, tolerance mm). */
function weld(m: IndexedMesh, tol = 1e-5): IndexedMesh {
  const nv = m.positions.length / 3;
  const map = new Uint32Array(nv);
  const grid = new Map<string, number[]>();
  const out: number[] = [];
  const inv = 1 / tol;
  for (let v = 0; v < nv; v++) {
    const x = m.positions[3 * v], y = m.positions[3 * v + 1], z = m.positions[3 * v + 2];
    const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
    const hit = grid.get(key);
    if (hit) { map[v] = hit[0]; continue; }
    const id = out.length / 3;
    out.push(x, y, z);
    grid.set(key, [id]);
    map[v] = id;
  }
  const idx = new Uint32Array(m.indices.length);
  for (let i = 0; i < idx.length; i++) idx[i] = map[m.indices[i]];
  return { positions: new Float32Array(out), indices: idx };
}

/** Drop unreferenced vertices and renumber. */
export function compact(positions: Float32Array, tris: ArrayLike<number>): IndexedMesh {
  const map = new Int32Array(positions.length / 3).fill(-1);
  const pos: number[] = [];
  const idx = new Uint32Array(tris.length);
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i];
    if (map[v] < 0) { map[v] = pos.length / 3; pos.push(positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]); }
    idx[i] = map[v];
  }
  return { positions: new Float32Array(pos), indices: idx };
}

/** For each undirected edge, the triangles using it. */
export function edgeTriangles(m: IndexedMesh): Map<number, number[]> {
  const e = new Map<number, number[]>();
  const I = m.indices;
  for (let t = 0; t < I.length / 3; t++) for (let k = 0; k < 3; k++) {
    const key = ekey(I[3 * t + k], I[3 * t + (k + 1) % 3]);
    const l = e.get(key);
    if (l) l.push(t); else e.set(key, [t]);
  }
  return e;
}

/**
 * Weld duplicates, drop degenerate/duplicate triangles, remove islands smaller than
 * minIslandRatio × largest component (by triangle count), make winding consistent.
 */
export function cleanMesh(input: IndexedMesh, opts: { minIslandRatio?: number } = {}): IndexedMesh {
  const ratio = opts.minIslandRatio ?? 0.02;
  const m = weld(input);
  const P = m.positions;
  const kept: number[] = [];
  const seen = new Set<string>();
  for (let t = 0; t < m.indices.length / 3; t++) {
    const a = m.indices[3 * t], b = m.indices[3 * t + 1], c = m.indices[3 * t + 2];
    if (a === b || b === c || a === c) continue;
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-12) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(a, b, c);
  }
  const tri = new Uint32Array(kept);
  const nt = tri.length / 3;
  const edges = edgeTriangles({ positions: P, indices: tri });
  // components + orientation via BFS
  const comp = new Int32Array(nt).fill(-1);
  const sizes: number[] = [];
  for (let s = 0; s < nt; s++) {
    if (comp[s] >= 0) continue;
    const id = sizes.length;
    let size = 0;
    const stack = [s];
    comp[s] = id;
    while (stack.length) {
      const t = stack.pop()!;
      size++;
      for (let k = 0; k < 3; k++) {
        const a = tri[3 * t + k], b = tri[3 * t + (k + 1) % 3];
        const nb = edges.get(ekey(a, b))!;
        if (nb.length !== 2) continue;
        const u = nb[0] === t ? nb[1] : nb[0];
        if (comp[u] >= 0) continue;
        comp[u] = id;
        // neighbour must traverse edge b->a; if it has a->b, flip it
        for (let j = 0; j < 3; j++) {
          if (tri[3 * u + j] === a && tri[3 * u + (j + 1) % 3] === b) {
            const tmp = tri[3 * u + 1]; tri[3 * u + 1] = tri[3 * u + 2]; tri[3 * u + 2] = tmp;
            break;
          }
        }
        stack.push(u);
      }
    }
    sizes.push(size);
  }
  const maxSize = Math.max(0, ...sizes);
  const out: number[] = [];
  for (let t = 0; t < nt; t++) if (sizes[comp[t]] >= ratio * maxSize) out.push(tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]);
  return compact(P, out);
}

/** Boundary loops as ordered vertex index arrays, longest first. */
export function boundaryLoops(m: IndexedMesh): Uint32Array[] {
  const I = m.indices;
  const directed = new Set<number>();
  for (let t = 0; t < I.length / 3; t++) for (let k = 0; k < 3; k++) {
    directed.add(I[3 * t + k] * 0x100000000 + I[3 * t + (k + 1) % 3]);
  }
  // boundary half-edge a->b exists where b->a doesn't; a vertex where the edge touches itself (bow-tie) has several
  const out = new Map<number, number[]>();
  for (const key of directed) {
    const a = Math.floor(key / 0x100000000), b = key % 0x100000000;
    if (!directed.has(b * 0x100000000 + a)) { const l = out.get(a); if (l) l.push(b); else out.set(a, [b]); }
  }
  // walk the boundary edges; whenever the walk comes back to a vertex already on it, that stretch is one closed loop
  const loops: Uint32Array[] = [];
  for (const start of out.keys()) {
    while (out.get(start)!.length) {
      const path: number[] = [start], at = new Map<number, number>([[start, 0]]);
      let v = start;
      for (;;) {
        const nx = out.get(v);
        if (!nx || !nx.length) break; // open end (should not happen on a proper mesh)
        const u = nx.pop()!;
        const k = at.get(u);
        if (k !== undefined) {
          const loop = path.splice(k);
          for (const w of loop) at.delete(w);
          if (loop.length >= 3) loops.push(new Uint32Array(loop));
          if (!path.length) break;
          v = path[path.length - 1];
          // u is still the vertex the walk is at: put it back on the path end
          path.push(u); at.set(u, path.length - 1); v = u;
          continue;
        }
        path.push(u); at.set(u, path.length - 1); v = u;
      }
    }
  }
  return loops.sort((a, b) => b.length - a.length);
}

export function vertexAdjacency(m: IndexedMesh): Uint32Array[] {
  const nv = m.positions.length / 3;
  const sets: Set<number>[] = Array.from({ length: nv }, () => new Set());
  const I = m.indices;
  for (let t = 0; t < I.length / 3; t++) for (let k = 0; k < 3; k++) {
    const a = I[3 * t + k], b = I[3 * t + (k + 1) % 3];
    sets[a].add(b); sets[b].add(a);
  }
  return sets.map((s) => Uint32Array.from(s));
}

export function mat4(cols: number[]): Mat4 { return { m: Float64Array.from(cols) }; }
export const IDENTITY: Mat4 = mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const r = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a.m[k * 4 + rr] * b.m[c * 4 + k];
    r[c * 4 + rr] = s;
  }
  return { m: r };
}

export function transformPoint(T: Mat4, p: ArrayLike<number>): Vec3 {
  const m = T.m;
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

export function applyMat4(m: IndexedMesh, T: Mat4): IndexedMesh {
  const p = new Float32Array(m.positions.length);
  for (let i = 0; i < p.length; i += 3) {
    const q = transformPoint(T, [m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
    p[i] = q[0]; p[i + 1] = q[1]; p[i + 2] = q[2];
  }
  return { positions: p, indices: m.indices };
}

export function bbox(m: IndexedMesh): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], m.positions[i + k]); max[k] = Math.max(max[k], m.positions[i + k]);
  }
  return { min, max };
}

/** Signed volume (mm³); positive when triangles wind outward. */
export function signedVolume(m: IndexedMesh): number {
  const P = m.positions, I = m.indices;
  let v = 0;
  for (let t = 0; t < I.length / 3; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1])
      - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c])
      + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

export function flipWinding(m: IndexedMesh): IndexedMesh {
  const idx = m.indices.slice();
  for (let t = 0; t < idx.length; t += 3) { const x = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = x; }
  return { positions: m.positions, indices: idx };
}

/** min/max without spreading into call arguments (spreads overflow the stack on large scans). */
export function minOf(a: ArrayLike<number>): number { let m = Infinity; for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return m; }
export function maxOf(a: ArrayLike<number>): number { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }

export function loopLengthMm(P: Float32Array, l: Uint32Array): number {
  let s = 0;
  for (let i = 0; i < l.length; i++) {
    const a = 3 * l[i], b = 3 * l[(i + 1) % l.length];
    s += Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
  }
  return s;
}

/** The scan's open outer edge: the boundary loop with the greatest length (null for a closed mesh). */
export function outerLoop(m: IndexedMesh): Uint32Array | null {
  let best: Uint32Array | null = null, bl = -1;
  for (const l of boundaryLoops(m)) { const len = loopLengthMm(m.positions, l); if (len > bl) { bl = len; best = l; } }
  return best;
}

/**
 * Close the holes inside a scan (gaps the scanner missed), leaving its outer edge open.
 * A loop counts as a hole when it is shorter than maxRatio × the outer edge. Each hole is closed by concentric
 * rings relaxed into a smooth patch, wound to match the surrounding triangles.
 */
export function fillHoles(m: IndexedMesh, opts: { maxRatio?: number; all?: boolean } = {}): { mesh: IndexedMesh; filled: number } {
  const maxRatio = opts.maxRatio ?? 0.3;
  const P = m.positions;
  const loops = boundaryLoops(m).map((l) => ({ l, len: loopLengthMm(P, l) })).sort((a, b) => b.len - a.len);
  // all: close the outer edge too (a small open piece made whole)
  const holes = opts.all ? loops : loops.slice(1).filter((h) => h.len < maxRatio * loops[0].len);
  if (!holes.length) return { mesh: m, filled: 0 };
  const pos: number[] = Array.from(P);
  const idx: number[] = Array.from(m.indices);
  for (const { l, len } of holes) {
    // concentric rings shrinking to the centre, then relaxed into a smooth membrane spanning the hole
    const n = l.length;
    const c = [0, 0, 0];
    for (const v of l) for (let k = 0; k < 3; k++) c[k] += P[3 * v + k] / n;
    let R = 0;
    for (const v of l) R += Math.hypot(P[3 * v] - c[0], P[3 * v + 1] - c[1], P[3 * v + 2] - c[2]) / n;
    const K = Math.max(2, Math.min(15, Math.round(R / (len / n))));
    const firstNew = pos.length / 3;
    const firstTri = idx.length / 3;
    // zip two closed rings (outer's edges already used as a→b, so new triangles take b→a)
    const zip = (outer: number[], inner: number[]) => {
      const no = outer.length, ni = inner.length;
      let i = 0, j = 0;
      while (i < no || j < ni) {
        if (j >= ni || (i < no && (i + 1) / no <= (j + 1) / ni)) { idx.push(outer[(i + 1) % no], outer[i % no], inner[j % ni]); i++; }
        else { idx.push(outer[i % no], inner[j % ni], inner[(j + 1) % ni]); j++; }
      }
    };
    let ring = Array.from(l);
    for (let r = 1; r < K; r++) {
      const t = r / K;
      const cnt = Math.max(6, Math.round(n * (1 - t)));
      const inner = Array.from({ length: cnt }, (_, k) => {
        const v = l[Math.floor((k * n) / cnt)];
        pos.push(P[3 * v] + t * (c[0] - P[3 * v]), P[3 * v + 1] + t * (c[1] - P[3 * v + 1]), P[3 * v + 2] + t * (c[2] - P[3 * v + 2]));
        return pos.length / 3 - 1;
      });
      zip(ring, inner);
      ring = inner;
    }
    pos.push(c[0], c[1], c[2]);
    const centre = pos.length / 3 - 1;
    for (let i = 0; i < ring.length; i++) idx.push(ring[(i + 1) % ring.length], ring[i], centre);
    // neighbours of the new points and of the hole edge (the edge also needs its outside neighbours)
    const edge = new Set(l);
    const nb = new Map<number, Set<number>>();
    const link = (a: number, b: number) => { if (a >= firstNew || edge.has(a)) (nb.get(a) ?? nb.set(a, new Set()).get(a)!).add(b); };
    const tris = [...Array(idx.length / 3).keys()].filter((t) => t >= firstTri || edge.has(idx[3 * t]) || edge.has(idx[3 * t + 1]) || edge.has(idx[3 * t + 2]));
    for (const t of tris) for (let k = 0; k < 3; k++) { const a = idx[3 * t + k], b = idx[3 * t + (k + 1) % 3]; link(a, b); link(b, a); }
    const free = [...nb.keys()].filter((v) => v >= firstNew);
    const lap = (v: number, out: number[]) => {
      const ns = nb.get(v)!;
      out[0] = out[1] = out[2] = 0;
      for (const u of ns) for (let k = 0; k < 3; k++) out[k] += pos[3 * u + k] / ns.size;
      for (let k = 0; k < 3; k++) out[k] -= pos[3 * v + k];
    };
    const tmp = [0, 0, 0];
    // first a membrane (spreads the points), then bending-energy smoothing so the patch meets the
    // surrounding surface without a crease
    for (let it = 0; it < 100; it++) for (const v of free) { lap(v, tmp); for (let k = 0; k < 3; k++) pos[3 * v + k] += tmp[k]; }
    const L = new Map<number, number[]>();
    for (let it = 0; it < 1000; it++) {
      for (const v of nb.keys()) { const o = [0, 0, 0]; lap(v, o); L.set(v, o); }
      for (const v of free) {
        const ns = nb.get(v)!, Lv = L.get(v)!;
        for (let k = 0; k < 3; k++) {
          let avg = 0;
          for (const u of ns) avg += (L.get(u)?.[k] ?? 0) / ns.size;
          pos[3 * v + k] -= 0.25 * (avg - Lv[k]);
        }
      }
    }
  }
  return { mesh: { positions: new Float32Array(pos), indices: Uint32Array.from(idx) }, filled: holes.length };
}

/** Connected pieces of a mesh (sharing vertices), largest (by triangles) first. */
export function splitComponents(m: IndexedMesh): IndexedMesh[] {
  const nv = m.positions.length / 3, I = m.indices;
  const parent = new Int32Array(nv).map((_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < I.length / 3; t++) {
    const a = find(I[3 * t]);
    for (const v of [I[3 * t + 1], I[3 * t + 2]]) { const b = find(v); if (a !== b) parent[b] = a; }
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < I.length / 3; t++) {
    const r = find(I[3 * t]);
    const g = groups.get(r); if (g) g.push(I[3 * t], I[3 * t + 1], I[3 * t + 2]); else groups.set(r, [I[3 * t], I[3 * t + 1], I[3 * t + 2]]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length).map((tri) => compact(m.positions, tri));
}
