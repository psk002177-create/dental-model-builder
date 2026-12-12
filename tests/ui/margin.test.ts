// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';
import { marginLoop } from '../fixtures/margin';
import { NullViewport } from '../../src/ui/viewport-types';
import type { Vec3 } from '../../src/geom/mesh';

class SpyBackend extends InlineBackend {
  built: unknown[] = [];
  call: InlineBackend['call'] = (fn, ...args) => { if (fn === 'buildModels') this.built.push(args[2]); return super.call(fn, ...args); };
}

it('a margin drawn in the margin step is ditched when the model is built', async () => {
  const vp = new NullViewport();
  const backend = new SpyBackend();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend, viewport: vp });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  await app.next(); await app.next();
  await app.whenIdle();
  expect(root.querySelector('nav.steps')!.textContent).toContain('마진');
  const next = () => root.querySelector<HTMLButtonElement>('button[data-act="next"]')!;
  expect(next().disabled).toBe(false); // margins are optional
  root.querySelector<HTMLButtonElement>('button[data-act="add-margin"][data-arch="lower"]')!.click();
  const mesh = app.state.files[0].mesh;
  const { loop } = marginLoop(mesh);
  const pts: Vec3[] = Array.from(loop).filter((_, i) => i % 3 === 0).map((v) => [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]]);
  const ev = new MouseEvent('pointerdown') as PointerEvent;
  expect(vp.interaction!.down!({ id: 'lower', point: pts[0] }, ev)).toBe(true);
  for (const p of pts.slice(1)) vp.interaction!.move!({ id: 'lower', point: p });
  vp.interaction!.up!();
  await app.whenIdle();
  expect(app.state.margins.length).toBe(1);
  expect(app.state.margins[0].line).not.toBeNull();
  // depth field
  const depth = root.querySelector<HTMLInputElement>('input[type=number][data-field="depthMm"]')!;
  depth.value = '1.2'; depth.dispatchEvent(new Event('change'));
  expect(app.state.ditch.depthMm).toBe(1.2);
  // remove + re-add is possible
  expect(root.querySelectorAll('button[data-act="remove-margin"]').length).toBe(1);
  for (let i = 0; i < 3; i++) await app.next();
  await app.whenIdle();
  const p = backend.built.at(-1) as { margins: { arch: string }[]; ditch: { depthMm: number } };
  expect(p.margins.length).toBe(1);
  expect(p.margins[0].arch).toBe('lower');
  expect(p.ditch.depthMm).toBe(1.2);
  expect(app.state.result?.lower).toBeTruthy();
}, 180000);
