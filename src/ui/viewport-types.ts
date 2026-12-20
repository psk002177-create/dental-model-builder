import type { IndexedMesh, Vec3 } from '../geom/mesh';

export interface Hit { id: string; point: Vec3 }
export interface Interaction {
  /** return true to start a drag (camera stays still) */
  down?(hit: Hit | null, ev: PointerEvent): boolean;
  move?(hit: Hit | null, ev?: PointerEvent): void;
  up?(): void;
  click?(hit: Hit): void;
  context?(hit: Hit | null, ev: MouseEvent): void;
  /** only these meshes can be hit (others, e.g. a see-through bite scan in front, are looked through); null = all */
  pickable?(): string[] | null;
}

export interface ViewportLike {
  /** creased: sharp edges (e.g. base wall to floor) are shaded as edges instead of smeared stripes */
  setMesh(id: string, mesh: IndexedMesh | null, color?: number, opacity?: number, creased?: boolean): void;
  setPoints(id: string, pts: Vec3[], color: number, size?: number): void;
  setLoop(id: string, pts: Vec3[], color: number): void;
  setClip(plane: { point: Vec3; normal: Vec3 } | null): void;
  fit(): void;
  /** fit, looking along -dir (camera placed toward dir) with `up` up on screen */
  fitFrom?(dir: Vec3, up: Vec3): void;
  /** screen-space distance (px) from a pointer event to a world point */
  screenDistance(ev: PointerEvent | MouseEvent, p: Vec3): number;
  interaction: Interaction | null;
  /** left-drag moves these meshes in the screen plane; onMoved gets the world-space translation on release */
  setMovable(ids: string[] | null, onMoved: ((id: string, delta: Vec3) => void) | null): void;
  /** show/hide a mesh and fade it (0 = solid, 1 = gone); kept for that id across setMesh */
  setDisplay(id: string, d: { on: boolean; fade: number }): void;
  /** camera view-projection matrix (column-major, 16 numbers) */
  viewProj?(): number[];
  /** a pointer event in screen coordinates (-1..1, y up) */
  toScreen?(ev: PointerEvent | MouseEvent): [number, number];
  /** a drawn outline over the view, in screen coordinates; null hides it */
  setLasso?(pts: [number, number][] | null): void;
  /** remove everything shown */
  clearAll?(): void;
}

export class NullViewport implements ViewportLike {
  interaction: Interaction | null = null;
  setMesh(_id?: string, _m?: IndexedMesh | null, _color?: number, _opacity?: number, _creased?: boolean) {}
  setPoints() {}
  setLoop() {}
  setClip() {}
  fit() {}
  screenDistance() { return Infinity; }
  setMovable(_ids?: string[] | null, _onMoved?: ((id: string, delta: Vec3) => void) | null) {}
  setDisplay(_id?: string, _d?: { on: boolean; fade: number }) {}
  clearAll() {}
}
