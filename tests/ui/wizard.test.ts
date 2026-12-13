// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';

it('wizard defaults reach export', async () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  await app.addFiles([
    { name: 'UpperJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'upper' })) },
    { name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) },
  ]);
  expect(root.querySelectorAll('select[data-role]').length).toBe(2);
  for (let i = 0; i < 4; i++) {
    const next = root.querySelector<HTMLButtonElement>('button[data-act="next"]')!;
    expect(next.disabled, `step ${app.step}`).toBe(false);
    await app.next();
  }
  expect(app.step).toBe(4);
  expect(root.querySelector("nav.steps")!.textContent).not.toContain("힌지");
  // hollow is set in the base step; no tilt, no vents
  expect(root.querySelector("nav.steps")!.textContent).not.toContain("할로우");
  await app.whenIdle();
  const dl = root.querySelectorAll<HTMLButtonElement>('button[data-act="download"]');
  expect(dl.length).toBe(2);
  dl.forEach((b) => expect(b.disabled).toBe(false));
}, 120000);

it('changing an earlier step drops the built models so export rebuilds', async () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  await app.addFiles([
    { name: 'UpperJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'upper' })) },
    { name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) },
  ]);
  for (let i = 0; i < 4; i++) await app.next();
  await app.whenIdle();
  expect(app.state.result).not.toBeNull();
  await app.prev();
  expect(app.step).toBe(3); // base
  const nums = root.querySelectorAll<HTMLInputElement>('input[type=number]');
  const lowerHeight = nums[nums.length - 1];
  lowerHeight.value = '25';
  lowerHeight.dispatchEvent(new Event('change'));
  await app.whenIdle();
  expect(app.state.height.lower.value).toBe(25);
  expect(app.state.result).toBeNull();
}, 120000);

it('works with only one arch loaded', async () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  while (app.step < 4) {
    expect(root.querySelector<HTMLButtonElement>('button[data-act="next"]')!.disabled, `step ${app.step}`).toBe(false);
    await app.next();
  }
  await app.whenIdle();
  const dl = root.querySelectorAll<HTMLButtonElement>('button[data-act="download"]');
  expect(dl.length).toBe(1);
  expect(dl[0].disabled).toBe(false);
}, 120000);

it('dragging a loaded scan moves it', async () => {
  const { NullViewport } = await import('../../src/ui/viewport-types');
  class SpyViewport extends NullViewport {
    movable: string[] | null = null;
    onMoved: ((id: string, d: [number, number, number]) => void) | null = null;
    setMovable(ids: string[] | null, cb: ((id: string, d: [number, number, number]) => void) | null) { this.movable = ids; this.onMoved = cb; }
  }
  const vp = new SpyViewport();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: vp });
  const lower = synthArch({ arch: 'lower' });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(lower) }]);
  expect(vp.movable).toContain('lower');
  const before = app.state.files[0].mesh.positions[2];
  vp.onMoved!('lower', [0, 0, -5]);
  expect(app.state.files[0].mesh.positions[2]).toBeCloseTo(before - 5, 4);
}, 60000);

it('shows a loaded scan right away even when its name gives no role', async () => {
  const { NullViewport } = await import('../../src/ui/viewport-types');
  const shown = new Map<string, unknown>();
  let fitted = 0;
  class SpyViewport extends NullViewport {
    setMesh(id: string, m: unknown) { if (m) shown.set(id, m); else shown.delete(id); }
    fit() { fitted++; }
  }
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: new SpyViewport() });
  await app.addFiles([{ name: 'scan 2024-11-03.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  expect(shown.size).toBe(1);
  expect(fitted).toBeGreaterThan(0);
}, 60000);

it('a loaded scan can be removed, and its mesh leaves the view', async () => {
  const { NullViewport } = await import('../../src/ui/viewport-types');
  const shown = new Map<string, unknown>();
  class SpyViewport extends NullViewport {
    setMesh(id: string, m: unknown) { if (m) shown.set(id, m); else shown.delete(id); }
  }
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: new SpyViewport() });
  await app.addFiles([
    { name: 'UpperJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'upper' })) },
    { name: 'scan.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) },
  ]);
  expect(shown.has('upper')).toBe(true);
  expect(root.querySelectorAll('button[data-act="remove"]').length).toBe(2);
  root.querySelector<HTMLButtonElement>('button[data-act="remove"][data-i="0"]')!.click();
  expect(app.state.files.map((f) => f.name)).toEqual(['scan.stl']);
  expect(shown.has('upper')).toBe(false);
  expect(shown.size).toBe(1);
  expect(root.querySelectorAll('button[data-act="remove"]').length).toBe(1);
}, 60000);

it('right-click never opens the browser menu anywhere in the app', () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  createApp(root, { backend: new InlineBackend() });
  for (const target of [root.querySelector('.view')!, root.querySelector('.panel')!, root]) {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    target.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  }
});

it('clicking a step in the top bar jumps there, walking through the steps between', async () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  const tab = (i: number) => root.querySelector<HTMLElement>(`nav.steps [data-step="${i}"]`)!;
  tab(3).click();
  await app.whenIdle(); await new Promise((r) => setTimeout(r, 0));
  expect(app.step).toBe(0); // nothing loaded: can't leave step 1
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  tab(3).click();
  for (let k = 0; k < 50 && app.step !== 3; k++) { await app.whenIdle(); await new Promise((r) => setTimeout(r, 10)); }
  expect(app.step).toBe(3);
  tab(0).click();
  for (let k = 0; k < 50 && app.step !== 0; k++) { await app.whenIdle(); await new Promise((r) => setTimeout(r, 10)); }
  expect(app.step).toBe(0);
}, 120000);

it('holes inside a loaded scan are filled automatically, and the user is told', async () => {
  const { punchHole } = await import('../fixtures/holes');
  const { boundaryLoops } = await import('../../src/geom/mesh');
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(punchHole(synthArch({ arch: 'lower' }))) }]);
  expect(boundaryLoops(app.state.files[0].mesh).length).toBe(1);
  expect(root.textContent).toContain('구멍 1개');
}, 60000);

it('the occlusion step can go on with the scans as they are, and picks go only to the scan asked for', async () => {
  const { NullViewport } = await import('../../src/ui/viewport-types');
  const { applyMat4, mat4 } = await import('../../src/geom/mesh');
  const vp = new NullViewport();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: vp });
  const lowerFar = applyMat4(synthArch({ arch: 'lower' }), mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -20, 1]));
  await app.addFiles([
    { name: 'UpperJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'upper' })) },
    { name: 'LowerJaw.stl', buffer: writeBinaryStl(lowerFar) },
  ]);
  await app.next();
  await app.whenIdle();
  expect(app.state.occlusion!.inOcclusion).toBe(false);
  expect(vp.interaction!.pickable!()).toEqual(['lower']);
  const next = () => root.querySelector<HTMLButtonElement>('button[data-act="next"]')!;
  expect(next().disabled).toBe(true);
  root.querySelector<HTMLButtonElement>('button[data-act="keep"]')!.click();
  expect(next().disabled).toBe(false);
}, 60000);
