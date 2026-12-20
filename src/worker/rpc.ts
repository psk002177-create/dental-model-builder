import { readMesh, writeBinaryStl, writeObj, writePly } from '../geom/io';
import { cleanMesh, fillHoles, splitComponents } from '../geom/mesh';
import { cutMesh } from '../geom/cut';
import { attachArch, closeOpenDie, looksLikeDie } from '../geom/die';
import { guessRole } from '../geom/roles';
import { alignWithBite, icp, kabsch, occlusionStatus } from '../geom/register';
import { fitOcclusalFrame, fitSingleArchFrame, tiltFrame } from '../geom/frame';
import { autoTrimLine, cutAlongTrim, pathFromControlPoints } from '../geom/trim';
import { autoHeight, extrudeToBase } from '../geom/base';
import { buildModels, defaultParams, type Progress } from '../geom/pipeline';
import { MeshInvalidError } from '../geom/manifold';
import { dieDitchCutter, ditchBelowMargin } from '../geom/ditch';
import { layoutPlate, printPose } from '../geom/layout';

/** Functions the UI may call in the worker. */
export const API = {
  readMesh, cleanMesh, fillHoles, cutMesh, splitComponents, looksLikeDie, closeOpenDie, attachArch, guessRole, occlusionStatus, kabsch, icp, alignWithBite, fitOcclusalFrame, fitSingleArchFrame, tiltFrame,
  autoTrimLine, pathFromControlPoints, cutAlongTrim, autoHeight, extrudeToBase,
  dieDitchCutter, ditchBelowMargin, printPose, layoutPlate,
  defaultParams, buildModels, writeBinaryStl, writePly, writeObj,
};
export type ApiName = keyof typeof API;

export interface Request { id: number; fn: ApiName; args: unknown[] }
export interface Response { id: number; ok: boolean; result?: unknown; error?: string; problems?: unknown }

export async function handle(req: Request, progress: Progress): Promise<Response> {
  const f = (API as Record<string, (...a: unknown[]) => unknown>)[req.fn];
  if (!f) return { id: req.id, ok: false, error: `알 수 없는 작업: ${String(req.fn)}` };
  try {
    const args = req.fn === 'buildModels' ? [...req.args.slice(0, 3), progress] : req.args;
    return { id: req.id, ok: true, result: await f(...args) };
  } catch (e) {
    return { id: req.id, ok: false, error: (e as Error).message, problems: e instanceof MeshInvalidError ? e.problems : undefined };
  }
}
