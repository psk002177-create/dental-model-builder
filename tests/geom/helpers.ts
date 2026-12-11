import type { IndexedMesh } from '../../src/geom/mesh';

/** Every directed edge appears exactly once and its reverse exactly once. */
export function isClosedOriented(m: IndexedMesh): boolean {
  const cnt = new Map<string, number>();
  const I = m.indices;
  for (let t = 0; t < I.length / 3; t++) for (let k = 0; k < 3; k++) {
    const key = `${I[3 * t + k]},${I[3 * t + (k + 1) % 3]}`;
    cnt.set(key, (cnt.get(key) ?? 0) + 1);
  }
  for (const [key, c] of cnt) {
    if (c !== 1) return false;
    const [a, b] = key.split(',');
    if (cnt.get(`${b},${a}`) !== 1) return false;
  }
  return true;
}

/** Signed volume (positive when normals point outward). */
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
