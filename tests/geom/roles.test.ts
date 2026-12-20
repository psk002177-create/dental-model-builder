import { expect, it } from 'vitest';
import { guessRole, patientKey } from '../../src/geom/roles';

it('guesses roles', () => {
  const cases: [string, string | null][] = [
    ['UpperJaw.stl', 'upper'], ['maxilla_scan.ply', 'upper'], ['상악.stl', 'upper'],
    ['LowerJaw.stl', 'lower'], ['mandibular.obj', 'lower'], ['하악.stl', 'lower'],
    ['bite_buccal.stl', 'bite'], ['occlusion.stl', 'bite'], ['교합.stl', 'bite'],
    ['scan1.stl', null], ['UPPERJAW.STL', 'upper'],
  ];
  for (const [f, r] of cases) expect(guessRole(f), f).toBe(r);
});

it('a tooth number in the name tells the arch (FDI: 1x/2x upper, 3x/4x lower)', () => {
  expect(guessRole('우경래 36.stl')).toBe('lower');
  expect(guessRole('정영자 46.stl')).toBe('lower');
  expect(guessRole('조영애 15.stl')).toBe('upper');
  expect(guessRole('kim_21.stl')).toBe('upper');
  expect(guessRole('scan 2024.stl')).toBe(null); // a year, not a tooth
  expect(guessRole('케이스 99.stl')).toBe(null);
});

it('files of one patient share a case key; different patients do not', () => {
  expect(patientKey('우경래 36.stl')).toBe(patientKey('우경래 26.stl'));
  expect(patientKey('우경래 36.stl')).not.toBe(patientKey('정영자 46.stl'));
  expect(patientKey('UpperJaw.stl')).toBe(patientKey('LowerJaw.stl'));
  expect(patientKey('2024-01-05_1234_UpperJaw.stl')).toBe(patientKey('2024-01-05_1234_LowerJaw.stl'));
  expect(patientKey('36.stl')).toBe('');
});
