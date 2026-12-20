// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createApp } from '../../src/ui/app';
import { InlineBackend } from '../fixtures/inline-backend';
import { writeBinaryStl } from '../../src/geom/io';
import { synthArch } from '../fixtures/synth';

async function setup(files: ('upper' | 'lower')[] = ['upper', 'lower'], backend = new InlineBackend()) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp(root, { backend });
  await app.addFiles(files.map((a) => ({ name: a === 'upper' ? 'UpperJaw.stl' : 'LowerJaw.stl', buffer: writeBinaryStl(synthArch({ arch: a })) })));
  return { root, app };
}

it('the base step holds the wall thickness and a preview; no tilt fields; vents on by default', async () => {
  const { root, app } = await setup(['lower']);
  while (app.step < 3) await app.next();
  await app.whenIdle();
  expect(root.querySelector('input[data-field="wall"]')).not.toBeNull();
  expect(root.querySelector('input[data-act="vents"]')).not.toBeNull();
  expect(root.textContent).not.toContain('기울기');
  expect(app.state.hollow.ventCount).toBe(4); // resin drain notches at the floor (asked 2026-12-20)
  root.querySelector<HTMLButtonElement>('button[data-act="preview"]')!.click();
  await app.whenIdle();
  expect(app.state.result?.lower).toBeTruthy();
}, 180000);

it('the margin step can preview the finished model', async () => {
  const { root, app } = await setup(['lower']);
  while (app.step < 2) await app.next();
  await app.whenIdle();
  root.querySelector<HTMLButtonElement>('button[data-act="preview"]')!.click();
  await app.whenIdle();
  expect(app.state.error).toBeNull();
  expect(app.state.result?.lower).toBeTruthy();
}, 180000);

it('when one model fails, the other can still be saved', async () => {
  class FailUpper extends InlineBackend {
    call: InlineBackend['call'] = (fn, ...a) => {
      if (fn === 'buildModels' && a[0] && !a[1]) return Promise.reject(new Error('상악 모델이 출력 가능한 상태가 아닙니다')) as never;
      return super.call(fn, ...a);
    };
  }
  const { root, app } = await setup(['upper', 'lower'], new FailUpper());
  while (app.step < 4) await app.next();
  await app.whenIdle();
  const btns = [...root.querySelectorAll<HTMLButtonElement>('button[data-act="download"]')];
  expect(btns.map((b) => b.disabled)).toEqual([true, false]);
  expect(root.querySelector('.status')!.textContent).toContain('상악');
}, 180000);

it('the browser back button goes to the previous step instead of leaving the page', async () => {
  const { app } = await setup(['lower']);
  while (app.step < 2) await app.next();
  await app.whenIdle();
  window.dispatchEvent(new PopStateEvent('popstate'));
  for (let k = 0; k < 50 && app.step !== 0; k++) { await app.whenIdle(); await new Promise((r) => setTimeout(r, 10)); }
  expect(app.step).toBe(0); // occlusion is passed over with one arch
  expect(app.state.files).toHaveLength(1);
  // leaving the page with work loaded asks first
  const ev = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
}, 120000);
