// The chord wheel: chord types with their formulas, correctly spelled notes, the chords of a key (circle of
// fifths), and naming a shape from its frets. Pure logic, used by the Chord wheel view.
import { noteToPc, parseChord, transposeChord } from './chords';
import type { ChordShape } from './model';
import { tuningMidi, uniformShift } from './voicings';

export type QualityGroup = 'Triads' | 'Suspended & added' | 'Sixths & sevenths' | 'Ninths';
export interface Quality {
  /** What follows the root in a chord name ("m7"). */
  suffix: string;
  /** "minor seventh" */
  label: string;
  /** Semitones above the root, in the order of the formula. */
  intervals: number[];
  /** The formula: "1 ♭3 5 ♭7". */
  degrees: string[];
  /** Other ways the same chord is written (suffixes). */
  aka: string[];
  group: QualityGroup;
  /** One line on how it sounds / where it is used. */
  feel: string;
}

export const QUALITIES: Quality[] = [
  { suffix: '', label: 'major', intervals: [0, 4, 7], degrees: ['1', '3', '5'], aka: ['maj', 'M'], group: 'Triads', feel: 'Bright, settled. The home chord of a major key.' },
  { suffix: 'm', label: 'minor', intervals: [0, 3, 7], degrees: ['1', '♭3', '5'], aka: ['min', '-'], group: 'Triads', feel: 'Darker, sad or tender. One note (the third) lower than major.' },
  { suffix: 'dim', label: 'diminished', intervals: [0, 3, 6], degrees: ['1', '♭3', '♭5'], aka: ['°', 'm(♭5)'], group: 'Triads', feel: 'Tense and unstable; wants to move on (the vii° of a key).' },
  { suffix: 'aug', label: 'augmented', intervals: [0, 4, 8], degrees: ['1', '3', '♯5'], aka: ['+', '(♯5)'], group: 'Triads', feel: 'Dreamy, unresolved; often a passing chord.' },
  { suffix: 'sus2', label: 'suspended second', intervals: [0, 2, 7], degrees: ['1', '2', '5'], aka: [], group: 'Suspended & added', feel: 'Open and airy: no third, so neither major nor minor.' },
  { suffix: 'sus4', label: 'suspended fourth', intervals: [0, 5, 7], degrees: ['1', '4', '5'], aka: ['sus'], group: 'Suspended & added', feel: 'Hanging; usually resolves to the major or minor chord.' },
  { suffix: 'add9', label: 'added ninth', intervals: [0, 4, 7, 2], degrees: ['1', '3', '5', '9'], aka: ['add2', '2'], group: 'Suspended & added', feel: 'Major with a shimmer on top. Loved in acoustic songs (Cadd9).' },
  { suffix: 'madd9', label: 'minor added ninth', intervals: [0, 3, 7, 2], degrees: ['1', '♭3', '5', '9'], aka: ['m(add9)', 'madd2'], group: 'Suspended & added', feel: 'Minor with a bittersweet, floating top.' },
  { suffix: '6', label: 'major sixth', intervals: [0, 4, 7, 9], degrees: ['1', '3', '5', '6'], aka: ['maj6', 'M6'], group: 'Sixths & sevenths', feel: 'Sweet and old-fashioned; a soft ending chord.' },
  { suffix: 'm6', label: 'minor sixth', intervals: [0, 3, 7, 9], degrees: ['1', '♭3', '5', '6'], aka: ['min6', '-6'], group: 'Sixths & sevenths', feel: 'Minor with a mysterious, noir colour.' },
  { suffix: '7', label: 'dominant seventh', intervals: [0, 4, 7, 10], degrees: ['1', '3', '5', '♭7'], aka: ['dom7'], group: 'Sixths & sevenths', feel: 'Bluesy pull back home (the V7 of a key).' },
  { suffix: 'maj7', label: 'major seventh', intervals: [0, 4, 7, 11], degrees: ['1', '3', '5', '7'], aka: ['M7', 'Δ7', 'Δ'], group: 'Sixths & sevenths', feel: 'Soft, warm, a little wistful.' },
  { suffix: 'm7', label: 'minor seventh', intervals: [0, 3, 7, 10], degrees: ['1', '♭3', '5', '♭7'], aka: ['min7', '-7'], group: 'Sixths & sevenths', feel: 'Mellow minor; smooth and relaxed.' },
  { suffix: '7sus4', label: 'dominant seventh, suspended fourth', intervals: [0, 5, 7, 10], degrees: ['1', '4', '5', '♭7'], aka: ['7sus'], group: 'Sixths & sevenths', feel: 'A seventh chord that hangs before resolving.' },
  { suffix: 'm7b5', label: 'half-diminished', intervals: [0, 3, 6, 10], degrees: ['1', '♭3', '♭5', '♭7'], aka: ['ø', 'ø7', 'm7(♭5)'], group: 'Sixths & sevenths', feel: 'Dark and searching; the ii of a minor key.' },
  { suffix: 'dim7', label: 'diminished seventh', intervals: [0, 3, 6, 9], degrees: ['1', '♭3', '♭5', '𝄫7'], aka: ['°7'], group: 'Sixths & sevenths', feel: 'Very tense; symmetrical, so the same shape moves by 3 frets.' },
  { suffix: '9', label: 'dominant ninth', intervals: [0, 4, 7, 10, 2], degrees: ['1', '3', '5', '♭7', '9'], aka: [], group: 'Ninths', feel: 'Funky, soulful seventh with extra colour.' },
  { suffix: 'm9', label: 'minor ninth', intervals: [0, 3, 7, 10, 2], degrees: ['1', '♭3', '5', '♭7', '9'], aka: ['min9', '-9'], group: 'Ninths', feel: 'Lush, smoky minor.' },
];
export const qualityBySuffix = (s: string) => QUALITIES.find(q => q.suffix === s) ?? QUALITIES[0];

// ---- spelling ----
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
/** How many letters above the root each formula degree sits (3 → a third → 2 letters up). */
const DEGREE_STEPS: Record<string, number> = { '1': 0, '2': 1, '9': 1, '♭3': 2, '3': 2, '4': 3, '♭5': 4, '5': 4, '♯5': 4, '6': 5, '𝄫7': 6, '♭7': 6, '7': 6 };

function spellOn(letterIdx: number, pc: number): string {
  const nat = LETTER_PC[letterIdx];
  let d = (((pc - nat) % 12) + 12) % 12; if (d > 6) d -= 12;
  const acc = d === 0 ? '' : d === 1 ? '#' : d === 2 ? '##' : d === -1 ? 'b' : d === -2 ? 'bb' : '?';
  return LETTERS[letterIdx] + acc;
}
const letterOf = (root: string) => LETTERS.indexOf(root[0].toUpperCase());

/** The notes of a chord, spelled from its root (C E G, Eb G Bb, B D F, Gb Bb Db Fb…). */
export function chordNotes(root: string, quality: Quality): string[] {
  const rpc = noteToPc(root); const li = letterOf(root);
  if (rpc === null || li < 0) return [];
  return quality.intervals.map((iv, k) => spellOn((li + DEGREE_STEPS[quality.degrees[k]]) % 7, (rpc + iv) % 12));
}

/** Show # and b as ♯ and ♭. */
export const pretty = (s: string) => s.replace(/##/g, '𝄪').replace(/#/g, '♯').replace(/bb(?=$|[^a-z])/g, '𝄫').replace(/(?<=[A-G])b/g, '♭');

// ---- the wheel (circle of fifths) ----
/** Major keys round the wheel, clockwise from the top: each one a fifth above the one before. */
export const WHEEL = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
/** The relative minor of each wheel key (same notes, same key signature). */
export const WHEEL_MINORS = ['Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm'];
/** Sharps (+) or flats (−) in each wheel key's signature. */
export const WHEEL_SIGNATURE = [0, 1, 2, 3, 4, 5, 6, -5, -4, -3, -2, -1];
/** Another name for the same sounding key, where there is a common one. */
export const ENHARMONIC: Record<string, string> = { 'F#': 'Gb', Db: 'C#', B: 'Cb', 'D#m': 'Ebm', Bbm: 'A#m', 'G#m': 'Abm' };

export interface KeyChord { roman: string; root: string; suffix: string; name: string; fn: string }
const ROMANS = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'];
const SCALE = [0, 2, 4, 5, 7, 9, 11];
const KEY_SUFFIX = ['', 'm', 'm', '', '', 'm', 'dim'];
const FUNCTION = ['home', 'leads to V', 'soft, like vi', 'away from home', 'pulls home', 'sad home (relative minor)', 'tension'];

/** The seven chords of a major key, spelled for the key: G → G Am Bm C D Em F#dim. */
export function keyChords(key: string): KeyChord[] {
  const kpc = noteToPc(key)!; const li = letterOf(key);
  return SCALE.map((st, k) => {
    const root = spellOn((li + k) % 7, (kpc + st) % 12);
    return { roman: ROMANS[k], root, suffix: KEY_SUFFIX[k], name: root + KEY_SUFFIX[k], fn: FUNCTION[k] };
  });
}

/** Where a key sits on the wheel (0 = C at the top), by sound (C# → the Db slot). */
export function wheelIndex(root: string): number {
  const pc = noteToPc(root);
  return Math.max(0, WHEEL.findIndex(k => noteToPc(k) === pc));
}

// ---- shapes ----
const STANDARD = [40, 45, 50, 55, 59, 64];

/**
 * The strings a shape is fingered on, and the chord name in that "shape space": for a whole tuning shifted down
 * (half/whole step) with names as shapes, a G shape is called G; with sounding names it's transposed.
 */
function shapeSpace(name: string, tuning: string, namesAreShapes: boolean): { name: string; strings: number[] } {
  const shift = uniformShift(tuning);
  if (shift === null) return { name, strings: tuningMidi(tuning) };
  return { name: namesAreShapes || shift === 0 ? name : transposeChord(name, -shift), strings: STANDARD };
}

/** The pitch classes a shape sounds (capo not counted), and its lowest one. */
export function shapePcs(frets: number[], strings: number[]): { pcs: number[]; bass: number | null } {
  const notes = frets.map((f, i) => (f >= 0 ? strings[i] + f : null)).filter((n): n is number => n !== null);
  if (!notes.length) return { pcs: [], bass: null };
  return { pcs: [...new Set(notes.map(n => n % 12))], bass: Math.min(...notes) % 12 };
}

/**
 * Does a shape really play this chord: no wrong notes, and every note that matters (the fifth may be left out
 * unless it's altered, as in dim or aug).
 */
export function shapePlays(shape: ChordShape, root: string, q: Quality, tuning: string, namesAreShapes: boolean): boolean {
  const sp = shapeSpace(root + q.suffix, tuning, namesAreShapes);
  const c = parseChord(sp.name); const r = c ? noteToPc(c.root) : null;
  if (r === null) return false;
  const want = q.intervals.map(i => (r + i) % 12);
  const need = q.intervals.filter(i => i !== 7).map(i => (r + i) % 12);
  const { pcs } = shapePcs(shape.frets, sp.strings);
  return pcs.length > 0 && pcs.every(p => want.includes(p)) && need.every(p => pcs.includes(p));
}

const NAME_SPELL = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
export interface NamedChord { name: string; root: string; quality: Quality; bass?: string; complete: boolean }

/**
 * Name a shape from its frets (low string first; −1 muted, 0 open), in the given tuning, without capo.
 * Best guess first: every note fits, the root in the bass, all notes present, simpler chords before richer ones.
 * Two different notes are an interval, not a chord (see shapeInterval): nothing is named for them.
 */
export function nameShape(frets: number[], tuning: string): NamedChord[] {
  const strings = tuningMidi(tuning);
  const { pcs, bass } = shapePcs(frets, strings);
  if (pcs.length < 3 || bass === null) return [];
  const out: (NamedChord & { score: number })[] = [];
  for (const r of pcs) {
    QUALITIES.forEach((q, qi) => {
      const want = q.intervals.map(i => (r + i) % 12);
      const need = q.intervals.filter(i => i !== 7).map(i => (r + i) % 12);
      if (!pcs.every(p => want.includes(p)) || !need.every(p => pcs.includes(p))) return;
      const complete = want.every(p => pcs.includes(p));
      const root = NAME_SPELL[r]; const b = bass !== r ? NAME_SPELL[bass] : undefined;
      const score = (b ? 0 : 100) + (complete ? 20 : 0) - q.intervals.length * 3 - qi * 0.1;
      out.push({ name: `${root}${q.suffix}${b ? `/${b}` : ''}`, root, quality: q, bass: b, complete, score });
    });
  }
  return out.sort((a, b) => b.score - a.score).map(({ score: _s, ...c }) => c);
}

/** Note names (sharps) a shape sounds, low to high string, with capo added: ["E", "B", "E", "G#", "B", "E"]. */
export function shapeNoteNames(frets: number[], tuning: string, capo = 0): (string | null)[] {
  const strings = tuningMidi(tuning);
  return frets.map((f, i) => (f >= 0 ? NAME_SPELL[(strings[i] + f + capo) % 12] : null));
}

/** MIDI notes a shape sounds (for hearing it), low to high, with capo. */
export function shapeMidi(frets: number[], tuning: string, capo = 0): number[] {
  const strings = tuningMidi(tuning);
  return frets.map((f, i) => (f >= 0 ? strings[i] + f + capo : -1)).filter(n => n >= 0);
}

const INTERVALS = ['unison', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', 'perfect 4th', 'tritone', 'perfect 5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th'];
/** When a shape sounds just two different notes: them (lowest first) and the interval, e.g. B, E: a perfect 4th. */
export function shapeInterval(frets: number[], tuning: string): { low: string; high: string; name: string } | null {
  const { pcs, bass } = shapePcs(frets, tuningMidi(tuning));
  if (pcs.length !== 2 || bass === null) return null;
  const other = pcs.find(p => p !== bass)!;
  return { low: NAME_SPELL[bass], high: NAME_SPELL[other], name: INTERVALS[(other - bass + 12) % 12] };
}

export const TUNINGS: { name: string; tuning: string }[] = [
  { name: 'Standard', tuning: 'E A D G B E' },
  { name: 'Drop D', tuning: 'D A D G B E' },
  { name: 'Half step down', tuning: 'Eb Ab Db Gb Bb Eb' },
  { name: 'Whole step down', tuning: 'D G C F A D' },
  { name: 'DADGAD', tuning: 'D A D G A D' },
  { name: 'Open G', tuning: 'D G D G B D' },
  { name: 'Open D', tuning: 'D A D F# A D' },
  { name: 'D A D F# B E (How Low)', tuning: 'D A D F# B E' },
];
