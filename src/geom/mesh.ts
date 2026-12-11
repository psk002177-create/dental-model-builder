export interface IndexedMesh { positions: Float32Array; indices: Uint32Array; }
export type Vec3 = [number, number, number];
/** column-major 4x4 */
export interface Mat4 { m: Float64Array }
/** z = occlusal plane normal (toward upper arch = +) */
export interface Frame { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 }
export type Arch = 'upper' | 'lower';

export const vertexCount = (m: IndexedMesh) => m.positions.length / 3;
export const triCount = (m: IndexedMesh) => m.indices.length / 3;
