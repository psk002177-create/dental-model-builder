// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';
import { NullViewport } from '../../src/ui/viewport-types';
import type { IndexedMesh } from '../../src/geom/mesh';

const xRange = (m: IndexedMesh) => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < m.positions.length; i += 3) { lo = Math.min(lo, m.positions[i]); hi = Math.max(hi, m.positions[i]); }
  return [lo, hi];
};
const apart = (a: IndexedMesh, b: IndexedMesh) => { const [a0, a1] = xRange(a), [b0, b1] = xRange(b); return a1 < b0 || b1 < a0; };

class Vp extends NullViewport {
  shown = new Map<string, IndexedMesh>();
  setMesh(id: string, m: IndexedMesh | null) { if (m) this.shown.set(id, m); else this.shown.delete(id); }
}

async function setup() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const vp = new Vp();
  const app = createApp(root, { backend: new InlineBackend(), viewport: vp });
  await app.addFiles([
    { name: 'UpperJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'upper' })) },
    { name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) },
  ]);
  return { root, vp, app };
}

it('loaded scans are shown side by side, not on top of each other; the occlusion step shows them as they sit', async () => {
  const { vp, app } = await setup();
  expect(apart(vp.shown.get('upper')!, vp.shown.get('lower')!)).toBe(true);
  // the files themselves keep their place
  expect(apart(app.state.files[0].mesh, app.state.files[1].mesh)).toBe(false);
  await app.next(); await app.whenIdle();
  expect(apart(vp.shown.get('upper')!, vp.shown.get('lower')!)).toBe(false);
}, 60000);

it('occlusion can be skipped: each arch is then made on its own, set apart from the other', async () => {
  const { root, app } = await setup();
  await app.next(); await app.whenIdle();
  root.querySelector<HTMLButtonElement>('button[data-act="skip-occlusion"]')!.click();
  await app.whenIdle();
  expect(root.querySelector<HTMLButtonElement>('button[data-act="next"]')!.disabled).toBe(false);
  for (let i = 0; i < 4; i++) await app.next();
  await app.whenIdle();
  expect(app.step).toBe(5);
  const r = app.state.result!;
  expect(r.upper && r.lower).toBeTruthy();
  expect(apart(r.upper!, r.lower!)).toBe(true);
  // and it can be switched back
  for (let i = 0; i < 4; i++) await app.prev();
  root.querySelector<HTMLButtonElement>('button[data-act="do-occlusion"]')!.click();
  await app.whenIdle();
  expect(app.state.aligned.lower).toBeNull();
}, 180000);
