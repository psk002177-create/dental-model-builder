import { autoHeight, extrudeToBase } from './base';
import { fitOcclusalFrame, fitSingleArchFrame } from './frame';
import { DEFAULT_DITCH, ditchBelowMargin, type DitchParams } from './ditch';
import { removableDie } from './sawdie';
import { labelCutter, type LabelParams } from './label';
import { buildHinge, DEFAULT_HINGE, type HingeParams } from './hinge';
import { DEFAULT_HOLLOW, hollowOpenBottom, subtractVents, ventCutters, type HollowParams } from './hollow';
import { fromManifold, lib, MeshInvalidError, toManifold, validateForPrint, type Manifold } from './manifold';
import type { Arch, Frame, IndexedMesh, Vec3 } from './mesh';
import { autoTrimLine, cutAlongTrim, type TrimLine } from './trim';

export interface BuildParams {
  frame: Frame;
  /** only the arches that are present */
  trim: Partial<Record<Arch, TrimLine>>;
  height: Record<Arch, number | 'auto'>;
  hollow: HollowParams;
  /** margins to ditch below (closed loops of vertex indices on that arch's scan) */
  margins?: { arch: Arch; pathVerts: Uint32Array }[];
  ditch?: DitchParams;
  /** separately scanned dies, already in place on their arch; merged into that model */
  dies?: { arch: Arch; mesh: IndexedMesh; removable?: boolean }[];
  /** closed cutters (ditch rings around dies) taken out of that arch's model before hollowing */
  ditchCutters?: { arch: Arch; mesh: IndexedMesh }[];
  /** text engraved into the front wall of the base */
  label?: LabelParams | null;
  /** null = no hinge (models are built on their own) */
  hinge: HingeParams | null;
}

/** The models per arch, and removable dies as their own pieces. */
export type BuildResult = Partial<Record<Arch, IndexedMesh>> & { dies?: { arch: Arch; mesh: IndexedMesh; up: Vec3 }[] };

export type Progress = (step: string, pct: number) => void;

/** Defaults: fitted occlusal plane (from both arches, or from the one present), auto trim (1mm inset), auto height. */
export function defaultParams(upper: IndexedMesh | null, lower: IndexedMesh | null): BuildParams {
  if (!upper && !lower) throw new Error('상악 또는 하악 파일이 필요합니다');
  const frame = upper && lower ? fitOcclusalFrame(upper, lower) : upper ? fitSingleArchFrame(upper, 'upper') : fitSingleArchFrame(lower!, 'lower');
  const trim: Partial<Record<Arch, TrimLine>> = {};
  if (upper) trim.upper = autoTrimLine(upper, 1);
  if (lower) trim.lower = autoTrimLine(lower, 1);
  return { frame, trim, height: { upper: 'auto', lower: 'auto' }, hollow: { ...DEFAULT_HOLLOW }, hinge: { ...DEFAULT_HINGE } };
}

/**
 * cut → base → hollow (open bottom) → + hinge part → validate. Output stays in the input (upper) coordinates.
 * Hollowing happens before the hinge is added so the hinge posts stay solid; vents are cut again afterwards.
 * A manual height that does not reach 1mm below the deepest trim point is rejected.
 */
export async function buildModels(upper: IndexedMesh | null, lower: IndexedMesh | null, p: BuildParams,
  onProgress: Progress = () => {}): Promise<BuildResult> {
  const src: Partial<Record<Arch, IndexedMesh>> = {};
  if (upper) src.upper = upper;
  if (lower) src.lower = lower;
  const arches = (['upper', 'lower'] as Arch[]).filter((a) => src[a]);
  if (!arches.length) throw new Error('상악 또는 하악 파일이 필요합니다');
  const name = (a: Arch) => (a === 'upper' ? '상악' : '하악');
  const solids: Partial<Record<Arch, IndexedMesh>> = {};
  const floorAt: Partial<Record<Arch, number>> = {};
  for (const arch of arches) {
    onProgress(`${arch}:base`, arch === 'upper' ? 5 : 25);
    const trim = p.trim[arch];
    if (!trim) throw new Error(`${name(arch)} 다듬는 선이 없습니다`);
    let scan = src[arch]!;
    // ditch below each margin first; vertex indices (and so the trim line) stay valid
    for (const mg of p.margins ?? []) if (mg.arch === arch) scan = ditchBelowMargin(scan, mg.pathVerts, p.ditch ?? DEFAULT_DITCH);
    const cut = cutAlongTrim(scan, trim, p.frame, arch);
    const minH = autoHeight(cut, p.frame, arch, { minBase: 1, minHeight: 0 });
    const h = p.height[arch] === 'auto' ? autoHeight(cut, p.frame, arch) : (p.height[arch] as number);
    if (h < minH) throw new Error(`${name(arch)} 모델 높이가 다듬는 선보다 낮습니다. ${Math.ceil(minH * 10) / 10}mm 이상으로 설정하세요`);
    solids[arch] = extrudeToBase(cut, p.frame, arch, h);
    floorAt[arch] = arch === 'lower' ? -h : h;
  }
  // the hinge needs both models; a single arch is built without it
  let hinge: { upperPart: Manifold; lowerPart: Manifold } | null = null;
  if (solids.upper && solids.lower && p.hinge) {
    onProgress('hinge', 45);
    hinge = buildHinge(solids.upper, solids.lower, p.frame, p.hinge);
  }
  const out: BuildResult = {};
  for (const arch of arches) {
    onProgress(`${arch}:hollow`, arch === 'upper' ? 55 : 75);
    let solid = toManifold(solids[arch]!);
    for (const c of p.ditchCutters ?? []) if (c.arch === arch) solid = solid.subtract(toManifold(c.mesh));
    let final = hollowOpenBottom(solid, p.frame, arch, p.hollow);
    if (hinge) {
      final = final.add(arch === 'upper' ? hinge.upperPart : hinge.lowerPart);
      final = subtractVents(final, ventCutters(solid, p.frame, arch, p.hollow)); // re-open vents in case hinge material covers them
    }
    if (p.label) {
      const cut = labelCutter(solid, p.frame, arch, p.label);
      if (cut) final = final.subtract(cut);
    }
    for (const d of p.dies ?? []) {
      if (d.arch !== arch) continue;
      if (d.removable) {
        const up: Vec3 = arch === 'lower' ? p.frame.z : [-p.frame.z[0], -p.frame.z[1], -p.frame.z[2]];
        const parts = removableDie(d.mesh, src[arch]!, up, p.ditch ?? DEFAULT_DITCH, solids[arch]!);
        if (parts) {
          let piece: Manifold;
          try { piece = toManifold(parts.top).add(toManifold(parts.post)); } catch { throw new Error(`${name(arch)} 지대치 파일이 닫혀 있지 않아 분리형 다이를 만들 수 없습니다`); }
          final = final.add(toManifold(parts.sleeve).intersect(solid)).subtract(toManifold(parts.socket));
          // boolean round-off can leave zero-volume slivers at the socket: drop them
          const keep = final.decompose().filter((x) => x.volume() > 0.01);
          final = keep.length === 1 ? keep[0] : lib().Manifold.union(keep);
          const v = validateForPrint(piece);
          if (!v.ok) throw new MeshInvalidError(`${name(arch)} 분리형 다이가 출력 가능한 상태가 아닙니다`, v.problems);
          (out.dies ??= []).push({ arch, mesh: fromManifold(piece), up: parts.axis });
          continue;
        }
      }
      // keep only what is above the floor so the model still stands flat
      const fz = floorAt[arch]!, sg = arch === 'lower' ? 1 : -1;
      const n: Vec3 = [p.frame.z[0] * sg, p.frame.z[1] * sg, p.frame.z[2] * sg];
      const fp = [0, 1, 2].map((k) => p.frame.origin[k] + p.frame.z[k] * fz);
      let dm: Manifold;
      try { dm = toManifold(d.mesh); } catch { throw new Error(`${name(arch)} 지대치 파일이 닫혀 있지 않아 합칠 수 없습니다`); }
      final = final.add(dm.trimByPlane(n, n[0] * fp[0] + n[1] * fp[1] + n[2] * fp[2]));
    }
    const v = validateForPrint(final);
    if (!v.ok) throw new MeshInvalidError(`${name(arch)} 모델이 출력 가능한 상태가 아닙니다`, v.problems);
    out[arch] = fromManifold(final);
  }
  onProgress('done', 100);
  return out;
}
