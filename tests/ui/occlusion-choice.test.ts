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

it('occlusion can be turned off in the load step: the occlusion step is passed over and each arch is made on its own, set apart', async () => {
  const { root, app } = await setup();
  const box = root.querySelector<HTMLInputElement>('input[data-act="occlusion-toggle"]')!;
  expect(box.checked).toBe(true);
  box.click();
  await app.next(); await app.whenIdle();
  expect(app.step).toBe(2); // straight to margin
  expect(root.querySelector<HTMLButtonElement>('button[data-step="1"]')!.disabled).toBe(true);
  while (app.step < 4) await app.next();
  await app.whenIdle();
  const r = app.state.result!;
  expect(r.upper && r.lower).toBeTruthy();
  expect(apart(r.upper!, r.lower!)).toBe(true);
  // back from margin skips occlusion too, and turning it on again brings the arches back together
  while (app.step > 0) await app.prev();
  root.querySelector<HTMLInputElement>('input[data-act="occlusion-toggle"]')!.click();
  expect(app.state.aligned.lower).toBeNull();
  await app.next(); await app.whenIdle();
  expect(app.step).toBe(1);
}, 180000);

it('with one arch the occlusion step is passed over', async () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: new Vp() });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  await app.next(); await app.whenIdle();
  expect(app.step).toBe(2);
}, 60000);
