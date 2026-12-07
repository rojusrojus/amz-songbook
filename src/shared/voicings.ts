// Chord shapes for diagrams: open-chord library, E/A-shape barre generator, and a voicing search for any tuning.
import { chordPitchClasses, isNoChord, noteToPc, parseChord, qualityIntervals, transposeChord, type Family } from './chords';
import type { ChordShape } from './model';

const STANDARD_MIDI = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4

/** "D A D F# B E" → MIDI notes, each string placed nearest its standard pitch. */
export function tuningMidi(tuning: string): number[] {
  const notes = tuning.trim().split(/\s+/);
  if (notes.length !== 6) return STANDARD_MIDI;
  return notes.map((n, i) => {
    const pc = noteToPc(n);
    if (pc === null) return STANDARD_MIDI[i];
    const std = STANDARD_MIDI[i];
    let d = (pc - (std % 12) + 12) % 12; if (d > 6) d -= 12;
    return std + d;
  });
}

/** If every string is shifted by the same amount from standard, that shift (e.g. −2); otherwise null. */
export function uniformShift(tuning: string): number | null {
  const t = tuningMidi(tuning);
  const d = t[0] - STANDARD_MIDI[0];
  return t.every((m, i) => m - STANDARD_MIDI[i] === d) ? d : null;
}

const x = -1;
const OPEN: Record<string, number[]> = {
  C: [x, 3, 2, 0, 1, 0], D: [x, x, 0, 2, 3, 2], E: [0, 2, 2, 1, 0, 0], G: [3, 2, 0, 0, 0, 3], A: [x, 0, 2, 2, 2, 0],
  Am: [x, 0, 2, 2, 1, 0], Em: [0, 2, 2, 0, 0, 0], Dm: [x, x, 0, 2, 3, 1],
  A7: [x, 0, 2, 0, 2, 0], D7: [x, x, 0, 2, 1, 2], E7: [0, 2, 0, 1, 0, 0], G7: [3, 2, 0, 0, 0, 1], C7: [x, 3, 2, 3, 1, 0], B7: [x, 2, 1, 2, 0, 2],
  Am7: [x, 0, 2, 0, 1, 0], Em7: [0, 2, 0, 0, 0, 0], Dm7: [x, x, 0, 2, 1, 1],
  Cmaj7: [x, 3, 2, 0, 0, 0], Fmaj7: [x, x, 3, 2, 1, 0], Gmaj7: [3, 2, 0, 0, 0, 2], Amaj7: [x, 0, 2, 1, 2, 0], Dmaj7: [x, x, 0, 2, 2, 2], Emaj7: [0, 2, 1, 1, 0, 0],
  Dsus2: [x, x, 0, 2, 3, 0], Dsus4: [x, x, 0, 2, 3, 3], Asus2: [x, 0, 2, 2, 0, 0], Asus4: [x, 0, 2, 2, 3, 0], Esus4: [0, 2, 2, 2, 0, 0],
  Cadd9: [x, 3, 2, 0, 3, 0], Gadd9: [3, 0, 0, 2, 0, 3], Dadd9: [x, x, 0, 2, 3, 0], Eadd9: [0, 2, 2, 1, 0, 2],
  A6: [x, 0, 2, 2, 2, 2], D6: [x, x, 0, 2, 0, 2], E6: [0, 2, 2, 1, 2, 0], C6: [x, 3, 2, 2, 1, 0],
  Am6: [x, 0, 2, 2, 1, 2], Dm6: [x, x, 0, 2, 0, 1], Em6: [0, 2, 2, 0, 2, 0],
  Edim: [0, 1, 2, 0, x, x], Bdim: [x, 2, 3, 4, 3, x], Caug: [x, 3, 2, 1, 1, 0], Eaug: [0, 3, 2, 1, 1, 0],
  'D/F#': [2, x, 0, 2, 3, 2], 'G/B': [x, 2, 0, 0, 0, 3], 'C/G': [3, 3, 2, 0, 1, 0], 'C/B': [x, 2, 2, 0, 1, 0], 'Am/G': [3, 0, 2, 2, 1, 0], 'D/A': [x, 0, 0, 2, 3, 2],
  Fm: [1, 3, 3, 1, 1, 1], F: [1, 3, 3, 2, 1, 1], Bm: [x, 2, 4, 4, 3, 2], B: [x, 2, 4, 4, 4, 2], Cm: [x, 3, 5, 5, 4, 3],
};

// Barre templates, offsets from the barre fret (x = muted).
const E_SHAPE: Partial<Record<Family, number[]>> = {
  maj: [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], '7': [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0], maj7: [0, x, 1, 1, 0, x],
  sus4: [0, 2, 2, 2, 0, 0], '7sus4': [0, 2, 0, 2, 0, 0], m6: [0, 2, 2, 0, 2, 0], '6': [0, 2, 2, 1, 2, 0], add9: [0, 2, 4, 1, 0, 0],
  dim: [0, 1, 2, 0, x, x], aug: [0, 3, 2, 1, 1, 0], m9: [0, 2, 0, 0, 0, 2], '9': [0, 2, 0, 1, 0, 2], dim7: [0, x, 2, 0, 2, 0], m7b5: [0, x, 0, 0, x, x],
};
const A_SHAPE: Partial<Record<Family, number[]>> = {
  maj: [x, 0, 2, 2, 2, 0], m: [x, 0, 2, 2, 1, 0], '7': [x, 0, 2, 0, 2, 0], m7: [x, 0, 2, 0, 1, 0], maj7: [x, 0, 2, 1, 2, 0],
  sus2: [x, 0, 2, 2, 0, 0], sus4: [x, 0, 2, 2, 3, 0], '7sus4': [x, 0, 2, 0, 3, 0], '6': [x, 0, 2, 2, 2, 2], m6: [x, 0, 2, 2, 1, 2],
  add9: [x, 0, 2, 4, 2, 0], dim: [x, 0, 1, 2, 1, x], aug: [x, 0, 3, 2, 2, 1], '9': [x, 0, 2, 4, 2, 3], m9: [x, 0, 2, 0, 1, 2],
  dim7: [x, 0, 1, 2, 1, 2], m7b5: [x, 0, 1, 0, 1, x],
};

function shape(frets: number[]): ChordShape {
  const fretted = frets.filter(f => f > 0);
  const max = fretted.length ? Math.max(...fretted) : 0;
  const min = fretted.length ? Math.min(...fretted) : 0;
  return { frets, baseFret: max <= 5 ? 1 : min };
}

/** E-shape or A-shape barre for any root and quality in standard tuning (the lower position wins). */
export function barreShape(name: string): ChordShape | null {
  const c = parseChord(name);
  if (!c) return null;
  const { family } = qualityIntervals(c.quality);
  const root = noteToPc(c.root)!;
  const eFret = ((root - 4) % 12 + 12) % 12 || 12; // root on the low E string
  const aFret = ((root - 9) % 12 + 12) % 12 || 12; // root on the A string
  const opts: number[][] = [];
  if (E_SHAPE[family]) opts.push(E_SHAPE[family]!.map(o => (o < 0 ? -1 : o + eFret)));
  if (A_SHAPE[family]) opts.push(A_SHAPE[family]!.map(o => (o < 0 ? -1 : o + aFret)));
  if (!opts.length) return null;
  opts.sort((a, b) => Math.min(...a.filter(f => f > 0)) - Math.min(...b.filter(f => f > 0)));
  return shape(opts[0]);
}

const cache = new Map<string, ChordShape | null>();

/** Best playable voicing of a chord on given open-string MIDI notes (frets 0–12, span ≤ 4). */
export function searchVoicing(name: string, strings: number[], lows: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]): ChordShape | null {
  const key = `${name}|${strings.join(',')}|${lows.join(',')}`;
  if (cache.has(key)) return cache.get(key)!;
  const pc = chordPitchClasses(name);
  if (!pc) { cache.set(key, null); return null; }
  let best: { score: number; frets: number[] } | null = null;
  for (const low of lows) {
    const choices = strings.map(open => {
      const c = [-1];
      for (let f = low === 0 ? 0 : low; f <= low + 3; f++) if (pc.pcs.includes((open + f) % 12)) c.push(f);
      if (low > 0 && pc.pcs.includes(open % 12)) c.push(0);
      return c;
    });
    const frets = new Array(6).fill(-1);
    const walk = (i: number) => {
      if (i === 6) {
        const sounding = frets.map((f, s) => (f < 0 ? null : strings[s] + f)).filter((n): n is number => n !== null);
        if (sounding.length < 4) return;
        const pcsHit = new Set(sounding.map(n => n % 12));
        if (!pc.required.every(r => pcsHit.has(r))) return;
        const first = frets.findIndex(f => f >= 0);
        const last = 5 - [...frets].reverse().findIndex(f => f >= 0);
        const inner = frets.slice(first, last + 1).filter(f => f < 0).length;
        if (inner > 1) return;
        const pressed = frets.filter(f => f > 0);
        const span = pressed.length ? Math.max(...pressed) - Math.min(...pressed) : 0;
        if (span > 3) return;
        const fingers = new Set(pressed).size;
        if (pressed.length > 4 && new Set(pressed).size > 3) return; // more than 4 fingers needed, no barre
        const bassPc = Math.min(...sounding) % 12;
        let score = sounding.length * 3 + frets.filter(f => f === 0).length * 2 - (pressed.length ? Math.min(...pressed) : 0) * 1.5 - inner * 4 - span - fingers * 0.5;
        if (bassPc === pc.bass) score += 6; else if (bassPc === pc.root) score += 2; else score -= 4;
        if (!best || score > best.score) best = { score, frets: [...frets] };
        return;
      }
      for (const f of choices[i]) { frets[i] = f; walk(i + 1); }
      frets[i] = -1;
    };
    walk(0);
  }
  const res = best ? shape((best as { frets: number[] }).frets) : null;
  cache.set(key, res);
  return res;
}

export interface VoicingContext {
  tuning: string;
  chordsAreShapes: boolean;
  defines: Record<string, ChordShape>;
  /** The player's own shapes for this tuning, for all songs: chord name → shape key ("x32010"). */
  prefs?: Record<string, string>;
  /** Shapes the player added for this tuning: chord name → shape keys. Offered right after the usual shape. */
  mine?: Record<string, string[]>;
}

/**
 * The shape to show for a (displayed) chord name, relative to the capo:
 * 1. a custom {define} for that name, then the player's own shape for all songs;
 * 2. standard tuning, or a uniformly shifted tuning whose chord names are shapes: library → barre generator;
 * 3. a uniformly shifted tuning in concert pitch: transpose to the shape name, then as 2;
 * 4. any other tuning (e.g. D A D F# B E): search voicings on the real strings.
 */
export function voicingFor(chord: string, ctx: VoicingContext): ChordShape | null {
  if (!chord || isNoChord(chord)) return null;
  if (ctx.defines[chord]) return ctx.defines[chord];
  const pref = ctx.prefs?.[chord] && shapeFromKey(ctx.prefs[chord]);
  if (pref) return pref;
  const shift = uniformShift(ctx.tuning);
  if (shift !== null) {
    const name = ctx.chordsAreShapes || shift === 0 ? chord : transposeChord(chord, -shift);
    if (OPEN[name]) return shape(OPEN[name]);
    return barreShape(name) ?? searchVoicing(name, STANDARD_MIDI);
  }
  return searchVoicing(chord, tuningMidi(ctx.tuning));
}

export const libraryChords = () => Object.keys(OPEN);

/** Every barre shape (E-shape and A-shape) of a chord in standard tuning. */
function barreShapes(name: string): ChordShape[] {
  const c = parseChord(name);
  if (!c) return [];
  const { family } = qualityIntervals(c.quality);
  const root = noteToPc(c.root)!;
  const eFret = ((root - 4) % 12 + 12) % 12 || 12; const aFret = ((root - 9) % 12 + 12) % 12 || 12;
  const out: ChordShape[] = [];
  if (E_SHAPE[family]) out.push(shape(E_SHAPE[family]!.map(o => (o < 0 ? -1 : o + eFret))));
  if (A_SHAPE[family]) out.push(shape(A_SHAPE[family]!.map(o => (o < 0 ? -1 : o + aFret))));
  return out;
}

/**
 * Shapes to choose from for a chord (the first is what is shown by default): the open shape, barre shapes, and
 * playable voicings higher up the neck. A chosen one is saved in the song as a {define}.
 */
export function voicingOptions(chord: string, ctx: VoicingContext, max = 6): ChordShape[] {
  if (!chord || isNoChord(chord)) return [];
  const noDefine = { ...ctx, defines: {}, prefs: {} };
  const shift = uniformShift(ctx.tuning);
  const name = shift !== null && !(ctx.chordsAreShapes || shift === 0) ? transposeChord(chord, -shift) : chord;
  const strings = shift !== null ? STANDARD_MIDI : tuningMidi(ctx.tuning);
  const all: (ChordShape | null)[] = [voicingFor(chord, noDefine), ...(ctx.mine?.[chord] ?? []).map(shapeFromKey)];
  if (shift !== null) { if (OPEN[name]) all.push(shape(OPEN[name])); all.push(...barreShapes(name)); }
  for (const low of [0, 2, 3, 5, 7, 9]) all.push(searchVoicing(name, strings, [low]));
  const seen = new Set<string>(); const out: ChordShape[] = [];
  for (const v of all) { if (!v) continue; const k = v.frets.join(','); if (seen.has(k)) continue; seen.add(k); out.push(v); if (out.length >= max) break; }
  return out;
}

/** A shape from its short key: "x32010", or with dots when a fret is 10 or higher ("x.10.12.12.11.10"). */
export function shapeFromKey(key: string | undefined): ChordShape | null {
  if (!key) return null;
  const parts = key.includes('.') ? key.split('.') : key.split('');
  if (parts.length !== 6 || parts.some(p => !/^(x|\d{1,2})$/i.test(p))) return null;
  const frets = parts.map(p => (/x/i.test(p) ? -1 : Number(p)));
  const pressed = frets.filter(f => f > 0);
  const max = pressed.length ? Math.max(...pressed) : 0;
  return { frets, baseFret: max <= 5 ? 1 : Math.min(...pressed) };
}
