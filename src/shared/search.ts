/** Lower case, no accents (ą → a, é → e), punctuation as spaces: so "beyonce" finds "Beyoncé" and "ACDC" finds "AC/DC". */
export function foldText(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** True when every word typed is somewhere in the fields, in any order ("radiohead creep" finds Creep · Radiohead). */
export function matchesSearch(query: string, ...fields: string[]): boolean {
  const words = foldText(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = foldText(fields.join(' '));
  const squashed = hay.replace(/ /g, '');
  return words.every(w => hay.includes(w) || squashed.includes(w));
}
