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
  expect(app.step).toBe(0);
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
