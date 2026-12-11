export type Role = 'upper' | 'lower' | 'bite';

const KEYWORDS: [Role, string[]][] = [
  ['bite', ['bite', 'occlusion', 'occlusal', 'buccal', '교합', 'bitescan']],
  ['upper', ['upper', 'maxilla', 'maxillary', '상악']],
  ['lower', ['lower', 'mandible', 'mandibular', '하악']],
];

/** Guess scan role from its file name (case-insensitive). Bite keywords win. */
export function guessRole(filename: string): Role | null {
  const name = filename.toLowerCase();
  for (const [role, words] of KEYWORDS) if (words.some((w) => name.includes(w))) return role;
  return null;
}
