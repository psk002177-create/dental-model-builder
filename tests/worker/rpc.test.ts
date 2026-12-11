import { expect, it } from 'vitest';
import { handle } from '../../src/worker/rpc';
import { synthArch } from '../fixtures/synth';

it('rpc dispatches to geometry functions and reports errors', async () => {
  const lo = synthArch({ arch: 'lower' });
  const ok = await handle({ id: 1, fn: 'guessRole', args: ['UpperJaw.stl'] }, () => {});
  expect(ok).toEqual({ id: 1, ok: true, result: 'upper' });
  const bad = await handle({ id: 2, fn: 'pathFromControlPoints', args: [lo, []] }, () => {});
  expect(bad.ok).toBe(false);
  expect(bad.error).toMatch(/3개/);
  const unknown = await handle({ id: 3, fn: 'nope' as never, args: [] }, () => {});
  expect(unknown.ok).toBe(false);
});
