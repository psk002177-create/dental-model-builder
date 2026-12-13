// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';

// jsdom has no canvas: stand in for the system-font tracing with a bar
vi.mock('../../src/ui/text', () => ({ textPolygons: (t: string, h: number) => (t.trim() ? [[[0, 0], [8, 0], [8, h], [0, h]]] : null) }));

it('a label typed in the base step is engraved on the models', async () => {
  const built: { label?: unknown }[] = [];
  class Spy extends InlineBackend { call: InlineBackend['call'] = (fn, ...a) => { if (fn === 'buildModels') built.push(a[2] as never); return super.call(fn, ...a); }; }
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new Spy() });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  while (app.step < 3) await app.next();
  await app.whenIdle();
  const txt = root.querySelector<HTMLInputElement>('input[data-field="label"]')!;
  txt.value = '홍길동 1234'; txt.dispatchEvent(new Event('change'));
  while (app.step < 4) await app.next();
  await app.whenIdle();
  expect(built.at(-1)!.label).toEqual({ polys: [[[0, 0], [8, 0], [8, 3], [0, 3]]], depthMm: 0.6 });
  expect(app.state.result?.lower).toBeTruthy();
}, 180000);
