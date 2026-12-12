// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';
import { NullViewport } from '../../src/ui/viewport-types';

it('each loaded scan can be hidden or faded from the panel at the top left of the view', async () => {
  const calls: [string, { on: boolean; fade: number }][] = [];
  class Vp extends NullViewport { setDisplay(id: string, d: { on: boolean; fade: number }) { calls.push([id, { ...d }]); } }
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: new Vp() });
  await app.addFiles([
    { name: 'UpperJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'upper' })) },
    { name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) },
  ]);
  const rows = root.querySelectorAll('.view .layers [data-layer]');
  expect([...rows].map((r) => r.getAttribute('data-layer'))).toEqual(['upper', 'lower']);
  const box = root.querySelector<HTMLInputElement>('.layers [data-layer="upper"] input[type=checkbox]')!;
  expect(box.checked).toBe(true);
  box.checked = false; box.dispatchEvent(new Event('change'));
  expect(calls.at(-1)).toEqual(['upper', { on: false, fade: 0 }]);
  const fade = root.querySelector<HTMLInputElement>('.layers [data-layer="lower"] input[type=range]')!;
  fade.value = '0.5'; fade.dispatchEvent(new Event('input'));
  expect(calls.at(-1)).toEqual(['lower', { on: true, fade: 0.5 }]);
  // the setting survives moving to another step
  await app.next(); await app.whenIdle();
  expect(root.querySelector<HTMLInputElement>('.layers [data-layer="upper"] input[type=checkbox]')!.checked).toBe(false);
}, 60000);
