import { expect, it } from 'vitest';
import { guessRole } from '../../src/geom/roles';

it('guesses roles', () => {
  const cases: [string, string | null][] = [
    ['UpperJaw.stl', 'upper'], ['maxilla_scan.ply', 'upper'], ['상악.stl', 'upper'],
    ['LowerJaw.stl', 'lower'], ['mandibular.obj', 'lower'], ['하악.stl', 'lower'],
    ['bite_buccal.stl', 'bite'], ['occlusion.stl', 'bite'], ['교합.stl', 'bite'],
    ['scan1.stl', null], ['UPPERJAW.STL', 'upper'],
  ];
  for (const [f, r] of cases) expect(guessRole(f), f).toBe(r);
});
