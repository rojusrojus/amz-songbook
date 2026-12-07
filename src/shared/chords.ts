// Chord names: parsing, transposing, simplifying and the notes they contain.

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
// Common spelling: sharps for C#, F#, G#; flats for Eb, Bb (Ab when the source used flats).
const MIXED = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteToPc(note: string): number | null {
  const m = /^([A-Ga-g])([#b♯♭]*)$/.exec(note.trim());
  if (!m) return null;
  let pc = LETTER[m[1].toUpperCase()];
  for (const a of m[2]) pc += a === '#' || a === '♯' ? 1 : -1;
  return ((pc % 12) + 12) % 12;
}

const QUALITY_OK = /^(maj|ma|M|min|mi|m|dim|aug|sus|add|no|omit|\+|°|ø|-|Δ|\d|b|#|\(|\)|,|\*)*$/;

export interface ParsedChord { root: string; quality: string; bass?: string }

/** Chord types written with capitals (DSus2, CMaj7, GAdd9) → the usual lowercase. "M7" (major 7th) stays as it is. */
const typeCase = (q: string) => q.replace(/sus|add|dim|aug|maj|min/gi, w => w.toLowerCase());

export function parseChord(name: string): ParsedChord | null {
  // ♭ and ♯ as typed or copied from a chord site (B♭6, F♯m) mean b and #.
  const m = /^([A-G](?:#|b)?)([^/\s]*)(?:\/([A-G](?:#|b)?))?$/.exec(name.trim().replace(/♭/g, 'b').replace(/♯/g, '#'));
  if (!m) return null;
  const quality = typeCase(m[2]);
  if (!QUALITY_OK.test(quality)) return null;
  // "Ab" etc are handled by the root group; reject things like "Bass" or "Em-ail" via QUALITY_OK above.
  return { root: m[1], quality, bass: m[3] };
}

export const isChord = (token: string) => parseChord(token) !== null;
export const isNoChord = (token: string) => /^(N\.?C\.?|n\.c\.)$/i.test(token);

function spell(pc: number, preferFlats: boolean, mixed: boolean) {
  return (mixed ? MIXED : preferFlats ? FLATS : SHARPS)[((pc % 12) + 12) % 12];
}

export function transposeChord(name: string, semitones: number, preferFlats?: boolean): string {
  if (!semitones) return name;
  const c = parseChord(name);
  if (!c) return name;
  const flats = preferFlats ?? (c.root.includes('b') || (c.bass?.includes('b') ?? false));
  const mixed = preferFlats === undefined && !flats;
  const root = spell(noteToPc(c.root)! + semitones, flats, mixed);
  const bass = c.bass ? spell(noteToPc(c.bass)! + semitones, flats, mixed) : undefined;
  return `${root}${c.quality}${bass ? `/${bass}` : ''}`;
}

export type Family = 'maj' | 'm' | '7' | 'm7' | 'maj7' | 'sus2' | 'sus4' | 'add9' | '6' | 'm6' | 'dim' | 'aug' | '9' | 'm9' | 'dim7' | 'm7b5' | '7sus4';

/** Interval content of a chord quality, as semitones above the root. */
export function qualityIntervals(q: string): { intervals: number[]; family: Family } {
  const s = q.replace(/[()]/g, '');
  const is = (re: RegExp) => re.test(s);
  if (is(/^(m7b5|ø7?|min7b5|-7b5)$/)) return { intervals: [0, 3, 6, 10], family: 'm7b5' };
  if (is(/^(dim7|°7|o7)$/)) return { intervals: [0, 3, 6, 9], family: 'dim7' };
  if (is(/^(dim|°|o)$/)) return { intervals: [0, 3, 6], family: 'dim' };
  if (is(/^(aug|\+|\+5|#5)$/)) return { intervals: [0, 4, 8], family: 'aug' };
  if (is(/^7sus4?$/)) return { intervals: [0, 5, 7, 10], family: '7sus4' };
  if (is(/^sus2$/)) return { intervals: [0, 2, 7], family: 'sus2' };
  if (is(/^sus4?$/)) return { intervals: [0, 5, 7], family: 'sus4' };
  if (is(/^(maj7|M7|ma7|Δ7?|maj9|M9|maj13)$/)) return { intervals: s.includes('9') ? [0, 4, 7, 11, 2] : [0, 4, 7, 11], family: 'maj7' };
  if (is(/^(m|min|mi|-)(maj7|M7)$/)) return { intervals: [0, 3, 7, 11], family: 'm7' };
  if (is(/^(m|min|mi|-)9$/)) return { intervals: [0, 3, 7, 10, 2], family: 'm9' };
  if (is(/^(m|min|mi|-)(7|11|13)$/)) return { intervals: [0, 3, 7, 10], family: 'm7' };
  if (is(/^(m|min|mi|-)6$/)) return { intervals: [0, 3, 7, 9], family: 'm6' };
  if (is(/^(m|min|mi|-)(add9|add2)$/)) return { intervals: [0, 3, 7, 2], family: 'm' };
  if (is(/^(m|min|mi|-)$/)) return { intervals: [0, 3, 7], family: 'm' };
  if (is(/^(add9|add2|2)$/)) return { intervals: [0, 4, 7, 2], family: 'add9' };
  if (is(/^(6|maj6|M6|6add9|69|6\/9)$/)) return { intervals: [0, 4, 7, 9], family: '6' };
  if (is(/^9$/)) return { intervals: [0, 4, 7, 10, 2], family: '9' };
  if (is(/^(7|11|13|7b9|7#9|7b5|7#5)$/)) return { intervals: [0, 4, 7, 10], family: '7' };
  if (is(/^(maj|M|ma)?$/)) return { intervals: [0, 4, 7], family: 'maj' };
  // Unknown extension: guess from whether it starts minor.
  return /^(m|min|mi|-)(?!aj)/.test(s) ? { intervals: [0, 3, 7], family: 'm' } : { intervals: [0, 4, 7], family: 'maj' };
}

/** Fm9 → Fm, Cmaj7 → C, G7sus4 → Gsus4, Bm7b5 → Bdim, slash bass dropped. */
export function simplifyChord(name: string): string {
  const c = parseChord(name);
  if (!c) return name;
  const { family } = qualityIntervals(c.quality);
  const q = ({ m: 'm', m7: 'm', m9: 'm', m6: 'm', dim: 'dim', dim7: 'dim', m7b5: 'dim', aug: 'aug', sus2: 'sus2', sus4: 'sus4', '7sus4': 'sus4' } as Record<string, string>)[family] ?? '';
  return c.root + q;
}

export function chordPitchClasses(name: string): { root: number; bass: number; pcs: number[]; required: number[] } | null {
  const c = parseChord(name);
  if (!c) return null;
  const root = noteToPc(c.root)!;
  const { intervals } = qualityIntervals(c.quality);
  const pcs = [...new Set(intervals.map(i => (root + i) % 12))];
  // The fifth may be left out unless altered (dim/aug); the ninth of an add9/9 chord is required.
  const required = intervals.filter(i => i !== 7).map(i => (root + i) % 12);
  return { root, bass: c.bass ? noteToPc(c.bass)! : root, pcs, required: [...new Set(required)] };
}

/** Display form of a sheet chord: transposed, then simplified if asked. */
export function displayChord(name: string, transpose: number, simplify: boolean): string {
  if (isNoChord(name)) return 'N.C.';
  const t = transposeChord(name, transpose);
  return simplify ? simplifyChord(t) : t;
}
