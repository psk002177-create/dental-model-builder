import { describe, expect, it } from 'vitest';
import { readMesh, writeBinaryStl } from '../../src/geom/io';
import { triCount, vertexCount } from '../../src/geom/mesh';
import { synthArch, TETRA } from '../fixtures/synth';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

function bboxOf(p: Float32Array) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) {
    mn[k] = Math.min(mn[k], p[i + k]); mx[k] = Math.max(mx[k], p[i + k]);
  }
  return [...mn, ...mx];
}

describe('mesh io', () => {
  it('round-trips binary STL', () => {
    const m = synthArch({ arch: 'lower' });
    const back = readMesh(writeBinaryStl(m), 'a.stl');
    expect(triCount(back)).toBe(triCount(m));
    const a = bboxOf(m.positions), b = bboxOf(back.positions);
    a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(1e-4));
  });

  it('reads ASCII STL', () => {
    const s = `solid t
facet normal 0 0 1
 outer loop
  vertex 0 0 0
  vertex 1 0 0
  vertex 1 1 0
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex 0 0 0
  vertex 1 1 0
  vertex 0 1 0
 endloop
endfacet
endsolid t`;
    const m = readMesh(enc(s), 'x.STL');
    expect(triCount(m)).toBe(2);
    expect(vertexCount(m)).toBe(4);
  });

  it('reads PLY and OBJ', () => {
    const v = TETRA.verts, f = TETRA.faces;
    const ply = ['ply', 'format ascii 1.0', 'element vertex 4', 'property float x', 'property float y',
      'property float z', 'element face 4', 'property list uchar int vertex_indices', 'end_header',
      ...v.map((p) => p.join(' ')), ...f.map((t) => `3 ${t.join(' ')}`)].join('\n');
    const obj = [...v.map((p) => `v ${p.join(' ')}`), ...f.map((t) => `f ${t.map((i) => i + 1).join(' ')}`)].join('\n');
    for (const [txt, name] of [[ply, 't.ply'], [obj, 't.obj']]) {
      const m = readMesh(enc(txt), name);
      expect(triCount(m)).toBe(4);
      expect(vertexCount(m)).toBe(4);
    }
  });
});

describe('export formats', () => {
  it('round-trips PLY and OBJ', async () => {
    const { writePly, writeObj } = await import('../../src/geom/io');
    const m = synthArch({ arch: 'upper', tris: 2000 });
    for (const [buf, name] of [[writePly(m), 'a.ply'], [writeObj(m), 'a.obj']] as const) {
      const back = readMesh(buf, name);
      expect(triCount(back)).toBe(triCount(m));
      expect(vertexCount(back)).toBe(vertexCount(m));
    }
  });
});
