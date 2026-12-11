import { autoHeight, extrudeToBase } from './base';
import { fitOcclusalFrame } from './frame';
import { buildHinge, DEFAULT_HINGE, type HingeParams } from './hinge';
import { DEFAULT_HOLLOW, hollowOpenBottom, ventCutter, type HollowParams } from './hollow';
import { fromManifold, MeshInvalidError, toManifold, validateForPrint } from './manifold';
import type { Arch, Frame, IndexedMesh } from './mesh';
import { autoTrimLine, cutAlongTrim, type TrimLine } from './trim';

export interface BuildParams {
  frame: Frame;
  trim: Record<Arch, TrimLine>;
  height: Record<Arch, number | 'auto'>;
  hollow: HollowParams;
  hinge: HingeParams;
}

export type Progress = (step: string, pct: number) => void;

/** Defaults: fitted occlusal plane, auto trim (1mm inset), auto height, default hollow and hinge. */
export function defaultParams(upper: IndexedMesh, lower: IndexedMesh): BuildParams {
  return {
    frame: fitOcclusalFrame(upper, lower),
    trim: { upper: autoTrimLine(upper, 1), lower: autoTrimLine(lower, 1) },
    height: { upper: 'auto', lower: 'auto' },
    hollow: { ...DEFAULT_HOLLOW },
    hinge: { ...DEFAULT_HINGE },
  };
}

/**
 * cut → base → hollow (open bottom) → + hinge part → validate. Output stays in the input (upper) coordinates.
 * Hollowing happens before the hinge is added so the hinge posts stay solid; vents are cut again afterwards.
 * A manual height that does not reach 1mm below the deepest trim point is rejected.
 */
export async function buildModels(upper: IndexedMesh, lower: IndexedMesh, p: BuildParams, onProgress: Progress = () => {}): Promise<Record<Arch, IndexedMesh>> {
  const src: Record<Arch, IndexedMesh> = { upper, lower };
  const solids = {} as Record<Arch, IndexedMesh>;
  const arches: Arch[] = ['upper', 'lower'];
  for (const arch of arches) {
    onProgress(`${arch}:base`, arch === 'upper' ? 5 : 25);
    const cut = cutAlongTrim(src[arch], p.trim[arch], p.frame, arch);
    const minH = autoHeight(cut, p.frame, arch, { minBase: 1, minHeight: 0 });
    const h = p.height[arch] === 'auto' ? autoHeight(cut, p.frame, arch) : (p.height[arch] as number);
    if (h < minH) throw new Error(`${arch === 'upper' ? '상악' : '하악'} 모델 높이가 다듬는 선보다 낮습니다. ${Math.ceil(minH * 10) / 10}mm 이상으로 설정하세요`);
    solids[arch] = extrudeToBase(cut, p.frame, arch, h);
  }
  onProgress('hinge', 45);
  const hinge = buildHinge(solids.upper, solids.lower, p.frame, p.hinge);
  const out = {} as Record<Arch, IndexedMesh>;
  for (const arch of arches) {
    onProgress(`${arch}:hollow`, arch === 'upper' ? 55 : 75);
    const solid = toManifold(solids[arch]);
    const hollow = hollowOpenBottom(solid, p.frame, arch, p.hollow);
    let final = hollow.add(arch === 'upper' ? hinge.upperPart : hinge.lowerPart);
    const vents = ventCutter(solid, p.frame, arch, p.hollow);
    if (vents) final = final.subtract(vents); // re-open vents in case hinge material covers them
    const v = validateForPrint(final);
    if (!v.ok) throw new MeshInvalidError(`${arch === 'upper' ? '상악' : '하악'} 모델이 출력 가능한 상태가 아닙니다`, v.problems);
    out[arch] = fromManifold(final);
  }
  onProgress('done', 100);
  return out;
}
