// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';

const file = (name: string, arch: 'upper' | 'lower') => ({ name, buffer: writeBinaryStl(synthArch({ arch })) });

it('files of different patients become separate cases, each with its own tab and its own step', async () => {
  const root = document.createElement('div'); document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  await app.addFiles([file('가환자 36.stl', 'lower'), file('나환자 15.stl', 'upper'), file('가환자 26.stl', 'upper')]);
  await app.whenIdle();
  expect(app.cases.map((c) => c.name)).toEqual(['가환자', '나환자']);
  expect(root.querySelectorAll('button[data-case]').length).toBe(2);
  // the tooth number picked the arch
  expect(app.state.files.map((f) => f.role).sort()).toEqual(['lower', 'upper']);
  await app.next();
  const stepA = app.step;
  expect(stepA).toBeGreaterThan(0);
  root.querySelector<HTMLButtonElement>('button[data-case="1"]')!.click();
  await app.whenIdle();
  expect(app.state.files.map((f) => f.name)).toEqual(['나환자 15.stl']);
  expect(app.state.files[0].role).toBe('upper');
  // 다음 moves the other case along, never past the step the open case is on (occlusion does not apply to one arch)
  expect(app.step).toBeLessThanOrEqual(stepA);
  root.querySelector<HTMLButtonElement>('button[data-case="0"]')!.click();
  await app.whenIdle();
  expect(app.step).toBe(stepA);
}, 120000);

it('files of one patient loaded later join that patient\'s case', async () => {
  const root = document.createElement('div'); document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  await app.addFiles([file('가환자 36.stl', 'lower')]);
  await app.addFiles([file('가환자 26.stl', 'upper')]);
  await app.whenIdle();
  expect(app.cases.length).toBe(1);
  expect(app.state.files.length).toBe(2);
}, 120000);

it('going on to the export builds every case, so all of them can go on one plate', async () => {
  const root = document.createElement('div'); document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend() });
  await app.addFiles([file('가환자 36.stl', 'lower'), file('나환자 46.stl', 'lower')]);
  await app.whenIdle();
  while (app.step < 4) await app.next();
  await app.whenIdle();
  expect(app.cases.map((c) => c.step)).toEqual([4, 4]);
  expect(root.querySelector('button[data-act="download-plate-all"]')!.textContent).toContain('2/2');
}, 600000);

it('the open case still shows its model after the other cases were moved along, and after switching tabs', async () => {
  const { NullViewport } = await import('../../src/ui/viewport-types');
  const shown = new Map<string, unknown>();
  class SpyViewport extends NullViewport {
    setMesh(id: string, m: unknown) { if (m) shown.set(id, m); else shown.delete(id); }
    clearAll() { shown.clear(); }
  }
  const root = document.createElement('div'); document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: new SpyViewport() });
  await app.addFiles([file('가환자 36.stl', 'lower'), file('나환자 46.stl', 'lower')]);
  await app.whenIdle();
  while (app.step < 4) await app.next();
  await app.whenIdle();
  expect(shown.get('lower')).toBe(app.state.result!.lower);
  await app.selectCase(1);
  expect(shown.get('lower')).toBe(app.state.result!.lower);
}, 600000);
