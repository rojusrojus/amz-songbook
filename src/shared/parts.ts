// Parts for other instruments, kept next to the song in songs/<slug>.parts.json so the main sheet (.cho) and the
// Ultimate Guitar text made from it are never touched. Every instrument follows the main sheet's bars; a part only adds
// what that instrument needs, per section (by its name): a second guitar's capo, tuning, shapes and riffs.
import type { BarSheet } from './bars';
import { displayChord, transposeChord } from './chords';
import type { ChordShape } from './model';
import { shapeFromKey, voicingFor, type VoicingContext } from './voicings';

export type Instrument = 'main' | 'guitar2';
export const INSTRUMENTS: { id: Instrument; label: string }[] = [{ id: 'main', label: 'Main' }, { id: 'guitar2', label: 'Guitar 2' }];

export interface SectionPart { tab?: string[]; note?: string }
export interface GuitarPart {
  capo: number;
  tuning: string;
  /** Shapes this guitar plays: chord name (as it plays it) → shape key ("355433"). */
  shapes: Record<string, string>;
  /** By section name: a riff or tab, and a note. */
  sections: Record<string, SectionPart>;
}
export interface SongParts { guitar2?: GuitarPart }

export const newGuitarPart = (tuning = 'E A D G B E'): GuitarPart => ({ capo: 0, tuning, shapes: {}, sections: {} });

const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : undefined);

/** Read a parts file; anything unexpected is dropped, never thrown. */
export function parseParts(text: string | null | undefined): SongParts {
  if (!text) return {};
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return {}; }
  const g = (raw as { guitar2?: Record<string, unknown> } | null)?.guitar2;
  if (!g || typeof g !== 'object') return {};
  const shapes: Record<string, string> = {};
  for (const [k, v] of Object.entries((g.shapes as Record<string, unknown>) ?? {})) if (typeof v === 'string' && shapeFromKey(v)) shapes[k.slice(0, 40)] = v;
  const sections: Record<string, SectionPart> = {};
  for (const [k, v] of Object.entries((g.sections as Record<string, unknown>) ?? {})) {
    const p = v as { tab?: unknown; note?: unknown } | null;
    if (!p || typeof p !== 'object') continue;
    const tab = Array.isArray(p.tab) ? p.tab.map(l => str(l, 400) ?? '').slice(0, 60) : undefined;
    const note = str(p.note, 400);
    if (tab?.some(l => l.trim()) || note?.trim()) sections[k.slice(0, 80)] = { ...(tab?.some(l => l.trim()) ? { tab } : {}), ...(note?.trim() ? { note } : {}) };
  }
  const capo = Math.max(0, Math.min(12, Math.round(Number(g.capo) || 0)));
  return { guitar2: { capo, tuning: str(g.tuning, 40)?.trim() || 'E A D G B E', shapes, sections } };
}

export function serializeParts(p: SongParts): string {
  return JSON.stringify(parseParts(JSON.stringify(p)), null, 2) + '\n';
}

export const hasParts = (p: SongParts) => !!p.guitar2;

/** Section names of the sheet. */
export const sectionNames = (sheet: BarSheet) => [...new Set(sheet.sections.map(s => s.name).filter(Boolean))];

/** Parts for sections the sheet no longer has (renamed or removed): kept, listed, never lost. */
export function unmatched(part: GuitarPart | undefined, sheet: BarSheet): string[] {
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
