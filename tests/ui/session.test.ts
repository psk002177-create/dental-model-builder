// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';
import { memoryStore } from '../../src/ui/session';

function open(store: ReturnType<typeof memoryStore>) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  return { root, app: createApp(root, { backend: new InlineBackend(), store }) };
}

it('work is saved as it goes and can be picked up again after the page is reopened', async () => {
  const store = memoryStore();
  const a = open(store);
  await a.app.whenReady();
  const lower = synthArch({ arch: 'lower' });
  await a.app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(lower) }]);
  while (a.app.step < 2) await a.app.next();
  await a.app.whenIdle();
  const d = a.root.querySelector<HTMLInputElement>('input[type=number][data-field="depthMm"]')!;
  d.value = '1.4'; d.dispatchEvent(new Event('change'));
  await a.app.flushSave();

  // the page is opened again
  const b = open(store);
  await b.app.whenReady();
  expect(b.app.state.files).toHaveLength(0);
  const resume = b.root.querySelector<HTMLButtonElement>('button[data-act="resume"]')!;
  expect(resume).not.toBeNull();
  resume.click();
  await b.app.whenReady(); await b.app.whenIdle();
  expect(b.app.step).toBe(2);
  expect(b.app.state.files.map((f) => f.name)).toEqual(['LowerJaw.stl']);
  expect(b.app.state.files[0].role).toBe('lower');
  expect(b.app.state.ditch.depthMm).toBe(1.4);
  expect(b.app.state.files[0].mesh.positions.length).toBe(a.app.state.files[0].mesh.positions.length);
  // and it goes on to a model
  while (b.app.step < 4) await b.app.next();
  await b.app.whenIdle();
  expect(b.app.state.result?.lower).toBeTruthy();
}, 240000);

it('starting fresh throws the saved work away', async () => {
  const store = memoryStore();
  const a = open(store);
  await a.app.whenReady();
  await a.app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  await a.app.flushSave();
  const b = open(store);
  await b.app.whenReady();
  b.root.querySelector<HTMLButtonElement>('button[data-act="discard"]')!.click();
  await b.app.flushSave();
  expect(b.root.querySelector('button[data-act="resume"]')).toBeNull();
  const c = open(store);
  await c.app.whenReady();
  expect(c.root.querySelector('button[data-act="resume"]')).toBeNull();
}, 120000);

it('every case is saved and comes back', async () => {
  const store = memoryStore();
  const a = open(store);
  await a.app.whenReady();
  await a.app.addFiles([
    { name: '가환자 36.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) },
    { name: '나환자 15.stl', buffer: writeBinaryStl(synthArch({ arch: 'upper' })) },
  ]);
  await a.app.whenIdle();
  await a.app.selectCase(1);
  await a.app.flushSave();
  const b = open(store);
  await b.app.whenReady();
  b.root.querySelector<HTMLButtonElement>('button[data-act="resume"]')!.click();
  await b.app.whenReady(); await b.app.whenIdle();
  expect(b.app.cases.map((c) => c.name)).toEqual(['가환자', '나환자']);
  expect(b.app.state.files.map((f) => f.name)).toEqual(['나환자 15.stl']);
  await b.app.selectCase(0);
  expect(b.app.state.files.map((f) => f.name)).toEqual(['가환자 36.stl']);
}, 240000);
