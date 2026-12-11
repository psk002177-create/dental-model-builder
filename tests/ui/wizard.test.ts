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
  for (let i = 0; i < 5; i++) {
    const next = root.querySelector<HTMLButtonElement>('button[data-act="next"]')!;
    expect(next.disabled, `step ${app.step}`).toBe(false);
    await app.next();
  }
  expect(app.step).toBe(5);
  await app.whenIdle();
  const dl = root.querySelectorAll<HTMLButtonElement>('button[data-act="download"]');
  expect(dl.length).toBe(2);
  dl.forEach((b) => expect(b.disabled).toBe(false));
}, 120000);
