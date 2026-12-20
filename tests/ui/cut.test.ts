// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';
import { NullViewport } from '../../src/ui/viewport-types';
import { bbox } from '../../src/geom/mesh';

/** a viewport looking straight down z; the screen spans the scan's x/y box */
class TopView extends NullViewport {
  box = { min: [-1, -1, -1], max: [1, 1, 1] };
  viewProj() {
    const [x0, y0] = this.box.min, [x1, y1] = this.box.max;
    const sx = 2 / (x1 - x0), sy = 2 / (y1 - y0);
    return [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 0.001, 0, -1 - x0 * sx, -1 - y0 * sy, 0, 1];
  }
  toScreen(ev: PointerEvent | MouseEvent): [number, number] { return [ev.clientX, ev.clientY]; }
}
const ev = (x: number, y: number) => ({ clientX: x, clientY: y }) as PointerEvent;

it('a scan can be cut with an outline drawn on screen, and the cut undone', async () => {
  const root = document.createElement('div'); document.body.appendChild(root);
  const vp = new TopView();
  const app = createApp(root, { backend: new InlineBackend(), viewport: vp });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  await app.whenIdle();
  const f = app.state.files[0];
  const before = f.mesh;
  vp.box = bbox(before) as typeof vp.box;
  root.querySelector<HTMLButtonElement>('button[data-act="cut"]')!.click();
  expect(root.querySelector('.cut-box')).not.toBeNull();
  root.querySelector<HTMLButtonElement>('button[data-act="cut-mode-lasso"]')!.click();
  // outline around the left half of the screen
  const it = vp.interaction!;
  expect(it.down!(null, ev(-1.1, -1.1))).toBe(true);
  for (const [x, y] of [[0, -1.1], [0, 1.1], [-1.1, 1.1]]) it.move!(null, ev(x, y));
  it.up!();
  root.querySelector<HTMLButtonElement>('button[data-act="cut-keep"]')!.click();
  await app.whenIdle();
  const after = app.state.files[0].mesh;
  expect(after).not.toBe(before);
  expect(after.indices.length).toBeLessThan(before.indices.length * 0.8);
  const mid = (vp.box.min[0] + vp.box.max[0]) / 2;
  expect(bbox(after).max[0]).toBeLessThan(mid + 1);
  // undo brings the scan back
  root.querySelector<HTMLButtonElement>('button[data-act="cut-undo"]')!.click();
  await app.whenIdle();
  expect(app.state.files[0].mesh).toBe(before);
}, 120000);

it('a straight line cut: draw a line, click the side to throw away', async () => {
  const root = document.createElement('div'); document.body.appendChild(root);
  const vp = new TopView();
  const app = createApp(root, { backend: new InlineBackend(), viewport: vp });
  await app.addFiles([{ name: 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: 'lower' })) }]);
  await app.whenIdle();
  const before = app.state.files[0].mesh;
  vp.box = bbox(before) as typeof vp.box;
  root.querySelector<HTMLButtonElement>('button[data-act="cut"]')!.click();
  root.querySelector<HTMLButtonElement>('button[data-act="cut-mode-line"]')!.click();
  expect(root.querySelector('button[data-act="cut-mode-line"].on')).not.toBeNull();
  const it = vp.interaction!;
  // a vertical line a quarter of the way in from the right
  expect(it.down!(null, ev(0.5, -0.3))).toBe(true);
  it.move!(null, ev(0.5, 0.3));
  it.up!();
  expect(root.textContent).toContain('지울 쪽');
  // click on the right of the line: that side goes
  expect(it.down!(null, ev(0.8, 0))).toBe(true);
  it.up!();
  await app.whenIdle();
  const after = app.state.files[0].mesh;
  expect(after.indices.length).toBeLessThan(before.indices.length);
  const x = (s: number) => vp.box.min[0] + ((s + 1) / 2) * (vp.box.max[0] - vp.box.min[0]);
  expect(bbox(after).max[0]).toBeLessThan(x(0.5) + 0.6);
  expect(bbox(after).min[0]).toBeCloseTo(bbox(before).min[0], 1); // the other side is untouched
}, 120000);
