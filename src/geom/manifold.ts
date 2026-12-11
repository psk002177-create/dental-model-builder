import Module from 'manifold-3d';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { maxOf, type IndexedMesh, type Vec3 } from './mesh';

export type { Manifold, ManifoldToplevel };

let wasmPromise: Promise<ManifoldToplevel> | null = null;
let wasm: ManifoldToplevel | null = null;

/** Load manifold-3d once. In the browser pass locateFile to serve the bundled .wasm. */
export function getManifold(locateFile?: () => string): Promise<ManifoldToplevel> {
  if (!wasmPromise) {
    wasmPromise = (Module as unknown as (o?: object) => Promise<ManifoldToplevel>)(locateFile ? { locateFile } : undefined)
      .then((w) => { w.setup(); wasm = w; return w; });
  }
  return wasmPromise;
}

export function lib(): ManifoldToplevel {
  if (!wasm) throw new Error('getManifold()을 먼저 호출해야 합니다');
  return wasm;
}

export class MeshInvalidError extends Error {
  constructor(message: string, readonly problems: Vec3[] = []) { super(message); }
}

/** Find edges not shared by exactly two oppositely-oriented triangles (for error display). */
export function openEdgeMidpoints(m: IndexedMesh, max = 200): Vec3[] {
  const cnt = new Map<number, number>();
  const I = m.indices, S = 0x100000000;
  for (let t = 0; t < I.length / 3; t++) for (let k = 0; k < 3; k++) {
    const key = I[3 * t + k] * S + I[3 * t + (k + 1) % 3];
    cnt.set(key, (cnt.get(key) ?? 0) + 1);
  }
  const out: Vec3[] = [];
  for (const [key, c] of cnt) {
    const a = Math.floor(key / S), b = key % S;
    if (c !== 1 || cnt.get(b * S + a) !== 1) {
      const P = m.positions;
      out.push([(P[3 * a] + P[3 * b]) / 2, (P[3 * a + 1] + P[3 * b + 1]) / 2, (P[3 * a + 2] + P[3 * b + 2]) / 2]);
      if (out.length >= max) break;
    }
  }
  return out;
}

export function toManifold(m: IndexedMesh): Manifold {
  const { Manifold, Mesh } = lib();
  const mesh = new Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }).merge();
  try {
    const x = new Manifold(mesh);
    if (x.status() !== 'NoError') throw new Error(String(x.status()));
    return x;
  } catch (e) {
    throw new MeshInvalidError(`메쉬가 닫혀 있지 않거나 꼬여 있습니다 (${(e as Error).message})`, openEdgeMidpoints(m));
  }
}

export function fromManifold(x: Manifold): IndexedMesh {
  const mesh = x.getMesh();
  const n = mesh.numProp;
  const positions = new Float32Array((mesh.vertProperties.length / n) * 3);
  for (let v = 0; v < positions.length / 3; v++) for (let k = 0; k < 3; k++) positions[3 * v + k] = mesh.vertProperties[v * n + k];
  return { positions, indices: new Uint32Array(mesh.triVerts) };
}

/** Printable = valid manifold, non-empty, positive volume, one connected piece. Problems = centres of stray pieces. */
export function validateForPrint(x: Manifold): { ok: boolean; problems: Vec3[] } {
  if (x.status() !== 'NoError' || x.isEmpty() || x.volume() <= 0) return { ok: false, problems: [] };
  const parts = x.decompose();
  if (parts.length > 1) {
    const vols = parts.map((p) => p.volume());
    const main = vols.indexOf(maxOf(vols));
    const problems = parts.filter((_, i) => i !== main).map((p) => {
      const b = p.boundingBox();
      return [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2) as Vec3;
    });
    return { ok: false, problems };
  }
  return { ok: true, problems: [] };
}
