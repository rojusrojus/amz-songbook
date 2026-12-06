// Parts for other instruments, kept next to the song in songs/<slug>.parts.json so the main sheet (.cho) and the
// Ultimate Guitar text made from it are never touched. Every instrument follows the main sheet's bars; a part only adds
// what that instrument needs, per section (by its name): a second guitar's capo, tuning, shapes and riffs.
import type { BarSheet } from './bars';
import { chordPitchClasses, displayChord, isNoChord, noteToPc, parseChord, transposeChord } from './chords';
import type { ChordShape } from './model';
import { parseGroove, PRESETS, withCrash, type Groove } from './drums';
import { shapeFromKey, voicingFor, type VoicingContext } from './voicings';

export type Instrument = 'main' | 'guitar2' | 'bass' | 'keys' | 'drums';
export const INSTRUMENTS: { id: Instrument; label: string; icon: string }[] = [
  { id: 'main', label: 'Main', icon: '🎸' }, { id: 'guitar2', label: 'Guitar 2', icon: '🎸' }, { id: 'bass', label: 'Bass', icon: '🎸' }, { id: 'keys', label: 'Keys', icon: '🎹' }, { id: 'drums', label: 'Drums', icon: '🥁' },
];

export interface SectionPart { tab?: string[]; note?: string }
export interface GuitarPart {
  capo: number;
  tuning: string;
  /** Shapes this guitar plays: chord name (as it plays it) → shape key ("355433"). */
  shapes: Record<string, string>;
  /** By section name: a riff or tab, and a note. */
  sections: Record<string, SectionPart>;
}
/** A bass: plays the root (or the slash note) of each chord, in concert pitch; a riff or note per part. */
export interface BassPart { tuning: string; sections: Record<string, SectionPart> }
/** Keys: the chords as they sound, on a keyboard; a riff or note per part. */
export interface KeysPart { sections: Record<string, SectionPart> }
/** Drums: a groove (one bar on a grid) for the song, and its own for any part that plays differently; a note per part. */
export interface DrumsPart {
  groove: Groove; grooves: Record<string, Groove>; sections: Record<string, SectionPart>;
  /** A fill on the last bar of every part (before the next one starts). */
  fill?: Groove;
  /** Per part: its own fill, or null for none; missing = the song fill. */
  fills?: Record<string, Groove | null>;
  /** A crash on the 1 of each new part. */
  crash?: boolean;
  /** The song's last bar plays this instead of the groove. */
  ending?: Groove;
  /** A crash and kick on the downbeat after the last bar, where the song stops. */
  endHit?: boolean;
}
export interface SongParts { guitar2?: GuitarPart; bass?: BassPart; keys?: KeysPart; drums?: DrumsPart }
export const newDrumsPart = (bpb = 4, ts?: string): DrumsPart => ({ groove: PRESETS[0].make(bpb, ts), grooves: {}, sections: {} });
/** The groove a part of the song plays: its own, or the song's. */
export const grooveFor = (d: DrumsPart, section: string | undefined) => (section && d.grooves[section]) || d.groove;
/** The fill at the end of a part: its own, none, or the song fill. */
export const fillFor = (d: DrumsPart, section: string | undefined) => (section && d.fills && section in d.fills ? d.fills[section] : d.fill) ?? undefined;

/** groove: what plays (with the crash); base: the groove before the crash was added. */
export interface DrumBar { groove: Groove; base: Groove; fill: boolean; crash: boolean; section: string; ending: boolean }
/**
 * What the drums play on each bar played (visit): the part's groove; its fill on the part's last bar (a repeated part
 * fills only at the end of its last repeat); a crash on the 1 where a new part starts, if wanted. Same objects for the
 * same bars, so the stage can tell when the groove changes.
 */
export function drumPlan(d: DrumsPart, sectionOf: (visit: number) => { index: number; name: string } | undefined, visits: number, bpb: number, last = visits - 1): DrumBar[] {
  const out: DrumBar[] = []; const crashed = new Map<Groove, Groove>();
  for (let i = 0; i < visits; i++) {
    const s = sectionOf(i); const name = s?.name ?? '';
    const prev = i > 0 ? sectionOf(i - 1) : undefined; const next = i < visits - 1 ? sectionOf(i + 1) : undefined;
    const fill = !!s && next !== undefined && next.index !== s.index ? fillFor(d, name) : undefined;
    const ending = i === last && !!d.ending;
    const base = ending ? d.ending! : fill ?? grooveFor(d, name); let g = base;
    const crash = !!d.crash && !!s && !!prev && prev.index !== s.index;
    if (crash) { if (!crashed.has(g)) crashed.set(g, withCrash(g, bpb)); g = crashed.get(g)!; }
    out.push({ groove: g, base, fill: !!fill && !ending, crash, section: name, ending });
  }
  return out;
}
export const newKeysPart = (): KeysPart => ({ sections: {} });

export const BASS_TUNINGS: [string, string][] = [['E A D G', '4-string standard'], ['B E A D G', '5-string'], ['D A D G', 'Drop D'], ['Eb Ab Db Gb', 'Half step down']];
export const newBassPart = (): BassPart => ({ tuning: 'E A D G', sections: {} });

export const newGuitarPart = (tuning = 'E A D G B E'): GuitarPart => ({ capo: 0, tuning, shapes: {}, sections: {} });

const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : undefined);

function parseSections(v: unknown): Record<string, SectionPart> {
  const sections: Record<string, SectionPart> = {};
  for (const [k, x] of Object.entries((v as Record<string, unknown>) ?? {})) {
    const p = x as { tab?: unknown; note?: unknown } | null;
    if (!p || typeof p !== 'object') continue;
    const tab = Array.isArray(p.tab) ? p.tab.map(l => str(l, 400) ?? '').slice(0, 60) : undefined;
    const note = str(p.note, 400);
    if (tab?.some(l => l.trim()) || note?.trim()) sections[k.slice(0, 80)] = { ...(tab?.some(l => l.trim()) ? { tab } : {}), ...(note?.trim() ? { note } : {}) };
  }
  return sections;
}

/** Read a parts file; anything unexpected is dropped, never thrown. */
export function parseParts(text: string | null | undefined): SongParts {
  if (!text) return {};
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return {}; }
  if (!raw || typeof raw !== 'object') return {};
  const out: SongParts = {};
  const g = (raw as { guitar2?: Record<string, unknown> }).guitar2;
  if (g && typeof g === 'object') {
    const shapes: Record<string, string> = {};
    for (const [k, v] of Object.entries((g.shapes as Record<string, unknown>) ?? {})) if (typeof v === 'string' && shapeFromKey(v)) shapes[k.slice(0, 40)] = v;
    const capo = Math.max(0, Math.min(12, Math.round(Number(g.capo) || 0)));
    out.guitar2 = { capo, tuning: str(g.tuning, 40)?.trim() || 'E A D G B E', shapes, sections: parseSections(g.sections) };
  }
  const b = (raw as { bass?: Record<string, unknown> }).bass;
  if (b && typeof b === 'object') {
    const t = str(b.tuning, 40)?.trim();
    out.bass = { tuning: t && bassMidi(t) ? t : 'E A D G', sections: parseSections(b.sections) };
  }
  const k = (raw as { keys?: Record<string, unknown> }).keys;
  if (k && typeof k === 'object') out.keys = { sections: parseSections(k.sections) };
  const d = (raw as { drums?: Record<string, unknown> }).drums;
  if (d && typeof d === 'object') {
    const grooves: Record<string, Groove> = {};
    for (const [n, v] of Object.entries((d.grooves as Record<string, unknown>) ?? {}).slice(0, 40)) { const g = parseGroove(v); if (g) grooves[n.slice(0, 80)] = g; }
    const fills: Record<string, Groove | null> = {};
    for (const [n, v] of Object.entries((d.fills as Record<string, unknown>) ?? {}).slice(0, 40)) fills[n.slice(0, 80)] = v === null ? null : parseGroove(v) ?? null;
    const fill = parseGroove(d.fill); const ending = parseGroove(d.ending);
    out.drums = { groove: parseGroove(d.groove) ?? PRESETS[0].make(4), grooves, sections: parseSections(d.sections),
      ...(fill ? { fill } : {}), ...(Object.keys(fills).length ? { fills } : {}), ...(d.crash === true ? { crash: true } : {}),
      ...(ending ? { ending } : {}), ...(d.endHit === true ? { endHit: true } : {}) };
  }
  return out;
}

export function serializeParts(p: SongParts): string {
  return JSON.stringify(parseParts(JSON.stringify(p)), null, 2) + '\n';
}

export const hasParts = (p: SongParts) => !!p.guitar2 || !!p.bass || !!p.keys || !!p.drums;

/** Section names of the sheet. */
export const sectionNames = (sheet: BarSheet) => [...new Set(sheet.sections.map(s => s.name).filter(Boolean))];

/** Parts for sections the sheet no longer has (renamed or removed): kept, listed, never lost. */
export function unmatched(part: { sections: Record<string, SectionPart> } | undefined, sheet: BarSheet): string[] {
  if (!part) return [];
  const names = new Set(sectionNames(sheet));
  return Object.keys(part.sections).filter(n => !names.has(n));
}

/**
 * The chord a second guitar plays: the main guitar's chord as shown (`shown`, with its transpose), sounding with the
 * main capo, played as a shape at this guitar's capo.
 */
export function guitar2Chord(shown: string, mainCapo: number, part: GuitarPart): string {
  const d = (mainCapo || 0) - (part.capo || 0);
  return d ? transposeChord(shown, d) : shown;
}

/** The chord name as guitar 2 shows it, from the written name. */
export const guitar2Name = (written: string, transpose: number, simplify: boolean, mainCapo: number, part: GuitarPart) =>
  guitar2Chord(displayChord(written, transpose, simplify), mainCapo, part);

/** Shapes for guitar 2: its own choices, then my shapes for its tuning, then the usual ones. */
export function guitar2Ctx(part: GuitarPart, prefs?: Record<string, string>): VoicingContext {
  const defines: Record<string, ChordShape> = {};
  for (const [k, v] of Object.entries(part.shapes)) { const s = shapeFromKey(v); if (s) defines[k] = s; }
  return { tuning: part.tuning, chordsAreShapes: true, defines, prefs: prefs ?? {} };
}

export const guitar2Shape = (name: string, part: GuitarPart, prefs?: Record<string, string>) => voicingFor(name, guitar2Ctx(part, prefs));

// ---------------------------------------------------------------- bass

const BASS4 = [28, 33, 38, 43]; // E1 A1 D2 G2
const BASS5 = [23, 28, 33, 38, 43]; // B0 E1 A1 D2 G2

/** "E A D G" / "B E A D G" → MIDI notes of the open strings (low → high), each nearest its standard pitch; null if not a bass tuning. */
export function bassMidi(tuning: string): number[] | null {
  const notes = tuning.trim().split(/\s+/);
  const std = notes.length === 4 ? BASS4 : notes.length === 5 ? BASS5 : null;
  if (!std) return null;
  const out: number[] = [];
  for (let i = 0; i < notes.length; i++) {
    const pc = noteToPc(notes[i]); if (pc === null) return null;
    let d = (pc - (std[i] % 12) + 12) % 12; if (d > 6) d -= 12;
    out.push(std[i] + d);
  }
  return out;
}

/**
 * The note a bass plays for a chord: its slash note (G/B → B) or its root, as it sounds (the main guitar's capo
 * added). `shown` is the chord as the main guitar shows it (with its transpose). Null for no chord.
 */
export function bassNote(shown: string, mainCapo: number): string | null {
  if (!shown || isNoChord(shown)) return null;
  const c = parseChord(transposeChord(shown, mainCapo || 0));
  return c ? c.bass ?? c.root : null;
}

export interface BassSpot { string: number; fret: number; main: boolean } // string: 0 = lowest

/** Where a note is on the bass up to `maxFret`; `main` = the lowest-sounding spot (on the lower fret when two sound the same). */
export function bassSpots(note: string, tuning: string, maxFret = 7): BassSpot[] {
  const pc = noteToPc(note); const open = bassMidi(tuning) ?? BASS4;
  if (pc === null) return [];
  const spots: (BassSpot & { midi: number })[] = [];
  open.forEach((m, s) => { for (let f = 0; f <= maxFret; f++) if ((m + f) % 12 === pc) spots.push({ string: s, fret: f, main: false, midi: m + f }); });
  if (!spots.length) return [];
  const best = spots.reduce((a, b) => (b.midi < a.midi || (b.midi === a.midi && b.fret < a.fret) ? b : a));
  return spots.map(({ midi: _, ...x }) => ({ ...x, main: x === best || (x.string === best.string && x.fret === best.fret) }));
}

// ---------------------------------------------------------------- keys

/** The chord as it sounds (the main guitar's capo added), for keys: `shown` is the main guitar's chord with its transpose. */
export const soundingChord = (shown: string, mainCapo: number) => (shown && !isNoChord(shown) ? transposeChord(shown, mainCapo || 0) : shown);

export interface KeysVoicing { left: number | null; right: number[] } // MIDI notes

/**
 * A plain keyboard voicing: the bass note (root, or the slash note) in the left hand between C3 and B3, and the chord
 * in the right hand, close together around middle C (the inversion whose notes sit nearest E4).
 */
export function keysVoicing(name: string): KeysVoicing | null {
  if (!name || isNoChord(name)) return null;
  const c = chordPitchClasses(name);
  if (!c) return null;
  const left = 48 + c.bass;
  const pcs = [...c.pcs].sort((a, b) => ((a - c.root + 12) % 12) - ((b - c.root + 12) % 12)); // root, then upwards: its rotations are the inversions
  let best: number[] = []; let score = Infinity;
  for (let k = 0; k < pcs.length; k++) {
    const order = [...pcs.slice(k), ...pcs.slice(0, k)];
    const notes: number[] = [];
    for (const pc of order) {
      const prev = notes[notes.length - 1];
      // The first note at or above A3; each next one the nearest above the one before.
      notes.push(prev === undefined ? 57 + (((pc - 57) % 12) + 12) % 12 : prev + ((((pc - prev) % 12) + 12) % 12 || 12));
    }
    const mean = notes.reduce((a, b) => a + b, 0) / notes.length;
    const sc = Math.abs(mean - 64) + (notes[notes.length - 1] - notes[0]) * 0.1 + (notes[notes.length - 1] > 76 ? 100 : 0);
    if (sc < score) { score = sc; best = notes; }
  }
  return { left, right: best };
}
