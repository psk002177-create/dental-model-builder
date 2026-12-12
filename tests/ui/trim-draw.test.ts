// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { autoTrimLine } from '../../src/geom/trim';
import { synthArch } from '../fixtures/synth';
import { NullViewport } from '../../src/ui/viewport-types';
import type { Vec3 } from '../../src/geom/mesh';

class CountingBackend extends InlineBackend {
  paths = 0;
  call: InlineBackend['call'] = (fn, ...args) => { if (fn === 'pathFromControlPoints') this.paths++; return super.call(fn, ...args); };
}

async function atBaseManual() {
  const vp = new NullViewport();
  const backend = new CountingBackend();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend, viewport: vp });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  await app.next(); await app.next(); await app.next();
  await app.whenIdle();
  [...root.querySelectorAll('button')].find((b) => b.textContent === '직접 그리기')!.click();
  await app.whenIdle();
  const ring = autoTrimLine(app.state.files[0].mesh, 1).controlPoints;
  const ev = new MouseEvent('pointerdown') as PointerEvent;
  return { app, vp, backend, ring, ev };
}

it('dragging on the model draws the trim line freehand', async () => {
  const { app, vp, ring, ev } = await atBaseManual();
  const hit = (p: Vec3) => ({ id: 'lower', point: p });
  expect(vp.interaction!.down!(hit(ring[0]), ev)).toBe(true);
  for (const p of ring.slice(1)) vp.interaction!.move!(hit(p));
  vp.interaction!.up!();
  await app.whenIdle();
  expect(app.state.trim.lower.points.length).toBeGreaterThanOrEqual(ring.length - 1);
  expect(app.state.trim.lower.line).not.toBeNull();
}, 120000);

it('quick clicks are coalesced: the line is not recomputed once per click', async () => {
  const { app, vp, backend, ring, ev } = await atBaseManual();
  backend.paths = 0;
  for (const p of ring.slice(0, 6)) {
    vp.interaction!.down!({ id: 'lower', point: p }, ev);
    vp.interaction!.up!();
  }
  await app.whenIdle();
  await new Promise((r) => setTimeout(r, 50));
  await app.whenIdle();
  expect(app.state.trim.lower.points.length).toBe(6);
  expect(app.state.trim.lower.line).not.toBeNull();
  expect(backend.paths).toBeLessThanOrEqual(2);
}, 120000);

it('a closed model (scan that already has a base) can still be trimmed by hand', async () => {
  const { buildModels, defaultParams } = await import('../../src/geom/pipeline');
  await (await import('../../src/geom/manifold')).getManifold();
  const scan = synthArch({ arch: 'lower' });
  const closed = (await buildModels(null, scan, defaultParams(null, scan))).lower!;
  const vp = new NullViewport();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend: new InlineBackend(), viewport: vp });
  await app.addFiles([{ name: 'LowerJaw-modelbase.stl', buffer: writeBinaryStl(closed) }]);
  await app.next(); await app.next(); await app.next();
  await app.whenIdle();
  // no open edge → no automatic line; the step must switch to drawing by hand and accept it
  expect(app.state.trim.lower.mode).toBe('manual');
  expect(vp.interaction).not.toBeNull();
  const ring = autoTrimLine(scan, 1).controlPoints;
  const ev = new MouseEvent('pointerdown') as PointerEvent;
  expect(vp.interaction!.down!({ id: 'lower', point: ring[0] }, ev)).toBe(true);
  for (const p of ring.slice(1)) vp.interaction!.move!({ id: 'lower', point: p });
  vp.interaction!.up!();
  await app.whenIdle();
  expect(app.state.trim.lower.line).not.toBeNull();
}, 120000);
