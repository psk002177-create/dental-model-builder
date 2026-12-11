import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import type { IndexedMesh, Vec3 } from './mesh';

/** Closest-point / raycast queries on a mesh. Does not modify the input mesh. */
export class SurfaceQuery {
  readonly bvh: MeshBVH;
  readonly geom: BufferGeometry;
  private hit: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
  private tmp = new Vector3();

  constructor(m: IndexedMesh) {
    this.geom = new BufferGeometry();
    this.geom.setAttribute('position', new BufferAttribute(m.positions, 3));
    this.geom.setIndex(new BufferAttribute(m.indices.slice(), 1)); // BVH reorders index in place
    this.bvh = new MeshBVH(this.geom);
  }

  /** Closest point on surface, distance, and the face normal there (unit, from winding). */
  closest(p: ArrayLike<number>, maxDist = Infinity): { point: Vec3; distance: number; normal: Vec3 } | null {
    this.tmp.set(p[0], p[1], p[2]);
    const h = this.bvh.closestPointToPoint(this.tmp, this.hit, 0, maxDist);
    if (!h) return null;
    return { point: [h.point.x, h.point.y, h.point.z], distance: h.distance, normal: this.faceNormal(h.faceIndex) };
  }

  faceNormal(f: number): Vec3 {
    const I = this.geom.index!.array, P = this.geom.getAttribute('position').array;
    const a = I[3 * f] * 3, b = I[3 * f + 1] * 3, c = I[3 * f + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  }
}
