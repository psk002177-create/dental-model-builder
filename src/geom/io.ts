import { BufferGeometry, Float32BufferAttribute, Mesh } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { mergeVertices, mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { IndexedMesh } from './mesh';

const MERGE_TOL = 1e-5;

function toIndexed(g: BufferGeometry): IndexedMesh {
  const pos = g.getAttribute('position');
  const clean = new BufferGeometry();
  clean.setAttribute('position', new Float32BufferAttribute(Array.from(pos.array as ArrayLike<number>), 3));
  if (g.index) clean.setIndex(Array.from(g.index.array));
  const merged = mergeVertices(clean.index ? clean.toNonIndexed() : clean, MERGE_TOL);
  return {
    positions: new Float32Array(merged.getAttribute('position').array as ArrayLike<number>),
    indices: new Uint32Array(merged.index!.array as ArrayLike<number>),
  };
}

/** Reads STL (ascii/binary), PLY or OBJ by file extension. Units are kept as-is (mm). */
export function readMesh(buf: ArrayBuffer, filename: string): IndexedMesh {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'stl') return toIndexed(new STLLoader().parse(buf));
  if (ext === 'ply') return toIndexed(new PLYLoader().parse(buf));
  if (ext === 'obj') {
    const group = new OBJLoader().parse(new TextDecoder().decode(buf));
    const geoms: BufferGeometry[] = [];
    group.traverse((o) => {
      if ((o as Mesh).isMesh) {
        const g = new BufferGeometry();
        g.setAttribute('position', (o as Mesh).geometry.getAttribute('position'));
        geoms.push(g);
      }
    });
    if (!geoms.length) throw new Error('OBJ 파일에 메쉬가 없습니다');
    return toIndexed(geoms.length === 1 ? geoms[0] : mergeGeometries(geoms)!);
  }
  throw new Error(`지원하지 않는 파일 형식입니다: ${filename}`);
}

export function writeBinaryStl(mesh: IndexedMesh): ArrayBuffer {
  const n = mesh.indices.length / 3;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, n, true);
  const p = mesh.positions;
  let o = 84;
  for (let t = 0; t < n; t++) {
    const a = mesh.indices[3 * t] * 3, b = mesh.indices[3 * t + 1] * 3, c = mesh.indices[3 * t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const v of [nx, ny, nz, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]]) {
      dv.setFloat32(o, v, true); o += 4;
    }
    dv.setUint16(o, 0, true); o += 2;
  }
  return buf;
}

/** Binary little-endian PLY (positions + triangle faces). */
export function writePly(mesh: IndexedMesh): ArrayBuffer {
  const nv = mesh.positions.length / 3, nt = mesh.indices.length / 3;
  const header = new TextEncoder().encode(
    `ply\nformat binary_little_endian 1.0\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\n` +
    `element face ${nt}\nproperty list uchar int vertex_indices\nend_header\n`);
  const buf = new ArrayBuffer(header.length + nv * 12 + nt * 13);
  new Uint8Array(buf).set(header);
  const dv = new DataView(buf);
  let o = header.length;
  for (let i = 0; i < nv * 3; i++) { dv.setFloat32(o, mesh.positions[i], true); o += 4; }
  for (let t = 0; t < nt; t++) {
    dv.setUint8(o, 3); o += 1;
    for (let k = 0; k < 3; k++) { dv.setInt32(o, mesh.indices[3 * t + k], true); o += 4; }
  }
  return buf;
}

/** Wavefront OBJ text (1-based indices). */
export function writeObj(mesh: IndexedMesh): ArrayBuffer {
  const lines: string[] = [];
  const P = mesh.positions, I = mesh.indices;
  for (let i = 0; i < P.length; i += 3) lines.push(`v ${P[i]} ${P[i + 1]} ${P[i + 2]}`);
  for (let t = 0; t < I.length; t += 3) lines.push(`f ${I[t] + 1} ${I[t + 1] + 1} ${I[t + 2] + 1}`);
  return new TextEncoder().encode(lines.join('\n') + '\n').buffer as ArrayBuffer;
}
