// @vitest-environment jsdom
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';
import { NullViewport } from '../../src/ui/viewport-types';
import { fromManifold, getManifold, lib } from '../../src/geom/manifold';
import type { IndexedMesh } from '../../src/geom/mesh';

beforeAll(async () => { await getManifold(); });

function dieOn(lower: IndexedMesh): IndexedMesh {
  const P = lower.positions;
  let top = 0;
  for (let v = 0; v < P.length / 3; v++) if (P[3 * v + 2] > P[3 * top + 2]) top = v;
  return fromManifold(lib().Manifold.cube([4, 4, 8], true).translate([P[3 * top], P[3 * top + 1], P[3 * top + 2] + 1]));
}
function combine(a: IndexedMesh, b: IndexedMesh): IndexedMesh {
  const n = a.positions.length / 3;
  const pos = new Float32Array(a.positions.length + b.positions.length); pos.set(a.positions); pos.set(b.positions, a.positions.length);
  return { positions: pos, indices: Uint32Array.from([...a.indices, ...Array.from(b.indices, (i) => i + n)]) };
}
class SpyBackend extends InlineBackend {
  built: { dies?: { arch: string }[] }[] = [];
  call: InlineBackend['call'] = (fn, ...args) => { if (fn === 'buildModels') this.built.push(args[2] as never); return super.call(fn, ...args); };
}
async function run(files: { name: string; buffer: ArrayBuffer }[]) {
  const backend = new SpyBackend();
  const shown = new Set<string>();
  class Vp extends NullViewport { setMesh(id: string, m: unknown) { if (m) shown.add(id); else shown.delete(id); } }
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend, viewport: new Vp() });
  await app.addFiles(files);
  return { app, backend, shown, root };
}

it('an abutment inside the same file as the scan becomes a die of that arch and is merged into the model', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { app, backend, shown } = await run([{ name: 'lower_model_with_abutment.stl', buffer: writeBinaryStl(combine(lower, dieOn(lower))) }]);
  expect(app.state.files.map((f) => f.role)).toEqual(['lower', 'die']);
  expect([...shown]).toContain('die-1');
  for (let i = 0; i < 5; i++) await app.next();
  await app.whenIdle();
  expect(backend.built.at(-1)!.dies).toEqual([expect.objectContaining({ arch: 'lower' })]);
  expect(app.state.result?.lower).toBeTruthy();
}, 180000);

it('a die loaded as its own file is recognised and attached to the arch it sits on', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { app, backend } = await run([
    { name: 'LowerJaw.stl', buffer: writeBinaryStl(lower) },
    { name: '구강 2.stl', buffer: writeBinaryStl(dieOn(lower)) },
  ]);
  expect(app.state.files[1].role).toBe('die');
  for (let i = 0; i < 5; i++) await app.next();
  await app.whenIdle();
  expect(backend.built.at(-1)!.dies).toEqual([expect.objectContaining({ arch: 'lower' })]);
}, 180000);

it('the gum around a die is ditched by default, previewed in the margin step, and can be turned off', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { app, backend, shown, root } = await run([{ name: 'lower_model_with_abutment.stl', buffer: writeBinaryStl(combine(lower, dieOn(lower))) }]);
  while (app.step < 2) await app.next();
  await app.whenIdle();
  const box = root.querySelector<HTMLInputElement>('input[data-act="die-ditch"]')!;
  expect(box.checked).toBe(true);
  expect([...shown]).toContain('ditch-0');
  while (app.step < 4) await app.next();
  await app.whenIdle();
  expect((backend.built.at(-1) as { ditchCutters?: unknown[] }).ditchCutters).toHaveLength(1);
  while (app.step > 2) await app.prev();
  root.querySelector<HTMLInputElement>('input[data-act="die-ditch"]')!.click();
  await app.whenIdle();
  expect([...shown]).not.toContain('ditch-0');
  while (app.step < 4) await app.next();
  await app.whenIdle();
  expect((backend.built.at(-1) as { ditchCutters?: unknown[] }).ditchCutters).toHaveLength(0);
}, 240000);

it('a die can be made removable: it is saved as its own piece', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { app, backend, root } = await run([{ name: 'lower_model_with_abutment.stl', buffer: writeBinaryStl(combine(lower, dieOn(lower))) }]);
  while (app.step < 2) await app.next();
  await app.whenIdle();
  const rm = root.querySelector<HTMLInputElement>('input[data-act="die-removable"]')!;
  expect(rm.checked).toBe(false);
  rm.click();
  while (app.step < 4) await app.next();
  await app.whenIdle();
  expect((backend.built.at(-1) as unknown as { dies: { removable: boolean }[] }).dies[0].removable).toBe(true);
  expect(app.state.error).toBeNull();
  expect(app.state.result?.dies).toHaveLength(1);
  expect(root.querySelectorAll('button[data-act="download-die"]')).toHaveLength(1);
}, 240000);

it('export saves CHITUBOX-ready files, and can put every piece on one plate', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { app, backend, root } = await run([{ name: 'lower_model_with_abutment.stl', buffer: writeBinaryStl(combine(lower, dieOn(lower))) }]);
  while (app.step < 2) await app.next();
  await app.whenIdle();
  root.querySelector<HTMLInputElement>('input[data-act="die-removable"]')!.click();
  while (app.step < 4) await app.next();
  await app.whenIdle();
  const calls: string[] = [];
  const orig = backend.call;
  backend.call = ((fn: string, ...a: unknown[]) => { calls.push(fn); return (orig as (f: string, ...x: unknown[]) => Promise<unknown>)(fn, ...a); }) as never;
  URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
  expect(root.querySelector<HTMLInputElement>('input[data-act="pose"]')!.checked).toBe(true);
  root.querySelector<HTMLButtonElement>('button[data-act="download"]')!.click();
  await app.whenIdle();
  expect(calls).toContain('printPose');
  // one plate button only: the per-case one is gone, the every-case one works for a single case too
  expect(root.querySelector('button[data-act="download-plate"]')).toBeNull();
  root.querySelector<HTMLButtonElement>('button[data-act="download-plate-all"]')!.click();
  await app.whenIdle();
  expect(calls).toContain('layoutPlate');
  expect(app.state.error).toBeNull();
  expect(app.state.status).toContain('한 판');
}, 240000);

it('margin depth can be set for dies and reaches the build', async () => {
  const lower = synthArch({ arch: 'lower' });
  const { app, backend, root } = await run([{ name: 'lower_model_with_abutment.stl', buffer: writeBinaryStl(combine(lower, dieOn(lower))) }]);
  while (app.step < 2) await app.next();
  await app.whenIdle();
  const f = root.querySelector<HTMLInputElement>('input[type=number][data-field="marginDepthMm"]')!;
  f.value = '0.8'; f.dispatchEvent(new Event('change'));
  while (app.step < 4) await app.next();
  await app.whenIdle();
  expect((backend.built.at(-1) as unknown as { ditch: { marginDepthMm: number } }).ditch.marginDepthMm).toBe(0.8);
}, 240000);
