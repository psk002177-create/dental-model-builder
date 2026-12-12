import { vertexAdjacency, type IndexedMesh } from './mesh';
import { dijkstra } from './trim';

export interface DitchParams { widthMm: number; depthMm: number }
export const DEFAULT_DITCH: DitchParams = { widthMm: 1.0, depthMm: 1.0 };

/**
 * Ditch below a margin: the surface on the gum side of the closed margin loop, within widthMm of it
 * (along the surface), is pushed into the model by depthMm, easing back to the original surface at
 * widthMm. The margin itself and the prep side stay exactly as scanned. Topology is unchanged.
 * The prep side is the smaller of the two parts the loop splits the mesh into.
 */
export function ditchBelowMargin(m: IndexedMesh, loop: Uint32Array, p: DitchParams = DEFAULT_DITCH): IndexedMesh {
  const P = m.positions, I = m.indices, nv = P.length / 3, nt = I.length / 3;
  const onLoop = new Uint8Array(nv);
  for (const v of loop) onLoop[v] = 1;
  const key = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  const wall = new Set<number>();
  for (let i = 0; i < loop.length; i++) wall.add(key(loop[i], loop[(i + 1) % loop.length]));
  // split triangles into the two sides of the loop
  const edgeTris = new Map<number, number[]>();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const kk = key(I[3 * t + k], I[3 * t + (k + 1) % 3]);
    const l = edgeTris.get(kk); if (l) l.push(t); else edgeTris.set(kk, [t]);
  }
  const region = new Int32Array(nt).fill(-1);
  const sizes: number[] = [];
  for (let s0 = 0; s0 < nt; s0++) {
    if (region[s0] >= 0) continue;
    const id = sizes.length; let size = 0;
    region[s0] = id;
    const st = [s0];
    while (st.length) {
      const t = st.pop()!; size++;
      for (let k = 0; k < 3; k++) {
        const kk = key(I[3 * t + k], I[3 * t + (k + 1) % 3]);
        if (wall.has(kk)) continue;
        for (const u of edgeTris.get(kk)!) if (region[u] < 0) { region[u] = id; st.push(u); }
      }
    }
    sizes.push(size);
  }
  // prep side = the smallest region touching the loop; everything else is gum side
  const touching = new Set<number>();
  for (let t = 0; t < nt; t++) if (onLoop[I[3 * t]] || onLoop[I[3 * t + 1]] || onLoop[I[3 * t + 2]]) touching.add(region[t]);
  if (touching.size < 2) throw new Error('마진선이 닫혀 있지 않습니다. 지대치 둘레를 한 바퀴 그려주세요');
  const prep = [...touching].sort((a, b) => sizes[a] - sizes[b])[0];
  const prepVert = new Uint8Array(nv);
  for (let t = 0; t < nt; t++) if (region[t] === prep) for (let k = 0; k < 3; k++) prepVert[I[3 * t + k]] = 1;

  // distance from the margin, walking only over the gum side
  const adj = vertexAdjacency(m).map((ns, v) => (prepVert[v] && !onLoop[v] ? new Uint32Array(0) : ns.filter((u) => !prepVert[u] || onLoop[u])));
  const { d } = dijkstra(m, adj, Array.from(loop));

  // area-weighted vertex normals
  const N = new Float64Array(3 * nv);
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const o of [a, b, c]) { N[o] += nx; N[o + 1] += ny; N[o + 2] += nz; }
  }
  const W = p.widthMm, D = p.depthMm;
  const band: number[] = [];
  for (let v = 0; v < nv; v++) if (!prepVert[v] && !onLoop[v] && d[v] < W) band.push(v);
  // which way is "into the model": outward normals on the gum point away from the prep
  const c = [0, 0, 0];
  for (const v of loop) for (let k = 0; k < 3; k++) c[k] += P[3 * v + k] / loop.length;
  let dir = 0;
  for (const v of band) dir += N[3 * v] * (P[3 * v] - c[0]) + N[3 * v + 1] * (P[3 * v + 1] - c[1]) + N[3 * v + 2] * (P[3 * v + 2] - c[2]);
  const inward = dir >= 0 ? -1 : 1;
  const out = Float32Array.from(P);
  for (const v of band) {
    const t = d[v] / W;
    const f = t <= 0.6 ? 1 : 0.5 * (1 + Math.cos(Math.PI * (t - 0.6) / 0.4));
    const l = Math.hypot(N[3 * v], N[3 * v + 1], N[3 * v + 2]) || 1;
    for (let k = 0; k < 3; k++) out[3 * v + k] += inward * D * f * N[3 * v + k] / l;
  }
  return { positions: out, indices: I };
}
