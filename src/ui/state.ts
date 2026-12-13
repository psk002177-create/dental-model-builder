import type { Arch, Frame, IndexedMesh, Vec3 } from '../geom/mesh';
import type { Role } from '../geom/roles';
import type { TrimLine } from '../geom/trim';
import { DEFAULT_HOLLOW, type HollowParams } from '../geom/hollow';
import { DEFAULT_DITCH, type DitchParams } from '../geom/ditch';
import { DEFAULT_HINGE, type HingeParams } from '../geom/hinge';
import type { BuildResult } from '../geom/pipeline';

export interface LoadedFile {
  name: string; mesh: IndexedMesh; role: Role | null; holesFilled?: number;
  /** die that came inside another file: it belongs to that file's arch */
  parent?: LoadedFile;
  /** die loaded on its own: the arch it was found to sit on */
  attach?: Arch | null;
  /** die: ditch the gum around it (default on) */
  ditch?: boolean;
  /** die: printed as its own piece that lifts out of a socket in the model */
  removable?: boolean;
}
export interface MarginState { arch: Arch; points: Vec3[]; line: TrimLine | null }
export interface TrimState { mode: 'auto' | 'manual'; inset: number; line: TrimLine | null; points: Vec3[] }
export interface HeightState { auto: boolean; value: number }

export interface AppState {
  files: LoadedFile[];
  /** lower (and bite) after registration; null = use the loaded mesh as is */
  aligned: { lower: IndexedMesh | null; bite: IndexedMesh | null };
  occlusion: { inOcclusion: boolean; minGap: number; overlapArea: number } | null;
  /** points picked for alignment, in pick-sequence order */
  picks: Vec3[];
  alignMsg: string;
  /** occlusal frame per arch (the same one for both when the arches are used in occlusion) */
  frameBase: Record<Arch, Frame> | null;
  /** align = bring the arches into occlusion; skip = each arch is made on its own, set apart from the other */
  occlusionMode: 'align' | 'skip';
  /** load step: view-only offsets that lay the loaded scans side by side (id → shift); null = lay out again */
  layout: Record<string, Vec3> | null;
  tilt: { roll: number; pitch: number };
  trim: Record<Arch, TrimState>;
  height: Record<Arch, HeightState>;
  /** margins (preps / abutments) to ditch below; edit = index being drawn */
  /** per-scan display in the view (id → shown, fade 0..1) */
  display: Record<string, { on: boolean; fade: number }>;
  margins: MarginState[];
  marginEdit: number | null;
  ditch: DitchParams;
  /** text engraved on the front of the base */
  label: { text: string; heightMm: number; depthMm: number };
  hollow: HollowParams;
  hinge: HingeParams;
  format: 'stl' | 'ply' | 'obj';
  /** saved files are turned base-down and centred, ready for CHITUBOX */
  pose: boolean;
  result: BuildResult | null;
  error: { message: string; problems: Vec3[] } | null;
  status: string;
}

export function initialState(): AppState {
  const trim = (): TrimState => ({ mode: 'auto', inset: 1, line: null, points: [] });
  return {
    files: [], aligned: { lower: null, bite: null }, occlusion: null, picks: [], alignMsg: '',
    frameBase: null, occlusionMode: 'align', layout: null, tilt: { roll: 0, pitch: 0 },
    trim: { upper: trim(), lower: trim() },
    height: { upper: { auto: true, value: 20 }, lower: { auto: true, value: 20 } },
    display: {}, margins: [], marginEdit: null, ditch: { ...DEFAULT_DITCH },
    label: { text: '', heightMm: 3, depthMm: 0.6 },
    hollow: { ...DEFAULT_HOLLOW }, hinge: { ...DEFAULT_HINGE }, format: 'stl', pose: true,
    result: null, error: null, status: '',
  };
}

export const byRole = (s: AppState, r: Role) => s.files.find((f) => f.role === r)?.mesh ?? null;
export const upperMesh = (s: AppState) => byRole(s, 'upper');
export const lowerMesh = (s: AppState) => s.aligned.lower ?? byRole(s, 'lower');
export const biteMesh = (s: AppState) => s.aligned.bite ?? byRole(s, 'bite');

/** Arches that have a scan, in upper-then-lower order. */
export const presentArches = (s: AppState): Arch[] =>
  (['upper', 'lower'] as Arch[]).filter((a) => (a === 'upper' ? upperMesh(s) : lowerMesh(s)));
export const bothArches = (s: AppState) => !!upperMesh(s) && !!lowerMesh(s);
