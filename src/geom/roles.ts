/** die = a separately scanned die / abutment that is merged into the model of the arch it belongs to */
export type Role = 'upper' | 'lower' | 'bite' | 'die';

const KEYWORDS: [Role, string[]][] = [
  ['bite', ['bite', 'occlusion', 'occlusal', 'buccal', '교합', 'bitescan']],
  ['upper', ['upper', 'maxilla', 'maxillary', '상악']],
  ['lower', ['lower', 'mandible', 'mandibular', '하악']],
];

/** Guess scan role from its file name (case-insensitive). Bite keywords win. */
export function guessRole(filename: string): Role | null {
  const name = filename.toLowerCase();
  for (const [role, words] of KEYWORDS) if (words.some((w) => name.includes(w))) return role;
  // a tooth number (FDI) standing on its own: 11–28 upper, 31–48 lower
  const base = name.replace(/\.[a-z0-9]+$/, '');
  for (const m of base.matchAll(/(?<![0-9])([1-4])([1-8])(?![0-9])/g)) return m[1] === '1' || m[1] === '2' ? 'upper' : 'lower';
  return null;
}

const ROLE_WORDS = ['upperjaw', 'lowerjaw', 'upper', 'lower', 'maxillary', 'maxilla', 'mandibular', 'mandible', 'jaw', 'bitescan',
  'bite', 'occlusion', 'occlusal', 'buccal', 'preparationscan', 'preparation', 'scan', '상악', '하악', '교합', '구강'];

/** Which patient a file belongs to: its name without extension, numbers, role words and separators ('' = can't tell). */
export function patientKey(filename: string): string {
  let n = filename.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  for (const w of ROLE_WORDS) n = n.split(w).join(' ');
  return n.replace(/[0-9_\-.,()\[\]\s]+/g, ' ').trim();
}
