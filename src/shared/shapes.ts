// Chord shapes chosen by the player, from the narrowest choice to the widest:
//   this chord only (in the sheet: [G~355433]) → this part ({x_define: …} inside the section) → this song ({define: …})
//   → all my songs (settings, per tuning) → the app's usual shape.
import type { BarSheet, SongSection } from './bars';
import type { ChordShape } from './model';
import { shapeFromKey, voicingFor, voicingOptions, type VoicingContext } from './voicings';

export { shapeFromKey };

/** A shape as a short key: "x32010", or with dots when a fret is 10 or higher ("x.10.12.12.11.10"). */
export function shapeKey(s: ChordShape): string {
  const parts = s.frets.map(f => (f < 0 ? 'x' : String(f)));
  return s.frets.some(f => f >= 10) ? parts.join('.') : parts.join('');
}

/** A barre: no open strings, and the lowest fret held down on two or more strings. */
export function isBarre(s: ChordShape | null | undefined): boolean {
  if (!s) return false;
  const sounding = s.frets.filter(f => f >= 0);
  if (sounding.some(f => f === 0) || sounding.length < 4) return false;
  const low = Math.min(...sounding);
  return sounding.filter(f => f === low).length >= 2;
}

/** The fret a barre shape is barred at (as played, from the capo), or null when it is not a barre. */
export function barreFret(s: ChordShape | null | undefined): number | null {
  if (!isBarre(s)) return null;
  return Math.min(...s!.frets.filter(f => f > 0));
}
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV'];
export const roman = (n: number) => ROMAN[n] ?? String(n);

export type ShapeScope = 'here' | 'part' | 'song' | 'all';
export interface ShapeSource { occ?: string; section?: SongSection }

/** Where the shape shown for a chord comes from. */
export function shapeScope(name: string, ctx: VoicingContext, src: ShapeSource): ShapeScope | 'default' {
  if (shapeFromKey(src.occ)) return 'here';
  if (src.section?.defines?.[name]) return 'part';
  if (ctx.defines[name]) return 'song';
  if (shapeFromKey(ctx.prefs?.[name])) return 'all';
  return 'default';
}

/** The shape to show for a chord at one spot (`name` as displayed; the spot's own choices only apply untransposed). */
export function shapeAt(name: string, ctx: VoicingContext, src: ShapeSource = {}): ChordShape | null {
  return shapeFromKey(src.occ) ?? src.section?.defines?.[name] ?? voicingFor(name, ctx);
}

/** The shapes to choose from: the app's usual one first, then barres and shapes up the neck. */
export function shapeChoices(name: string, ctx: VoicingContext, max = 6): ChordShape[] {
  return voicingOptions(name, { ...ctx, prefs: {} }, max);
}

const clone = (s: BarSheet): BarSheet => JSON.parse(JSON.stringify(s));
const same = (a: ChordShape | null | undefined, b: ChordShape | null | undefined) => !!a && !!b && shapeKey(a) === shapeKey(b);

/**
 * Choose a shape for a chord name at a scope. Narrower choices for that name inside the scope are cleared, so what
 * you pick is what you see there. Picking the usual shape (or what the wider scope gives) removes the choice.
 * Returns the new sheet and, for 'all', the new preference (null = remove it).
 */
export function chooseShape(sheet: BarSheet, ctx: VoicingContext, name: string, shape: ChordShape, scope: ShapeScope,
  where: { s: number; r: number; bar: number; chord: number }): { sheet: BarSheet; pref?: string | null } {
  const sh = clone(sheet);
  const sec = sh.sections[where.s];
  const clearOcc = (secs: SongSection[]) => secs.forEach(s => s.rows.forEach(r => r.bars.forEach(b => b.chords.forEach(c => { if (c.name === name) delete c.shape; }))));
  const clearPart = (secs: SongSection[]) => secs.forEach(s => { if (s.defines) { delete s.defines[name]; if (!Object.keys(s.defines).length) delete s.defines; } });
  if (scope === 'here') {
    const c = sec?.rows[where.r]?.bars[where.bar]?.chords[where.chord];
    if (!c) return { sheet };
    const wider = shapeAt(name, ctx, { section: sec });
    if (same(wider, shape)) delete c.shape; else c.shape = shapeKey(shape);
    return { sheet: sh };
  }
  if (scope === 'part') {
    if (!sec) return { sheet };
    clearOcc([sec]);
    const wider = voicingFor(name, ctx);
    if (same(wider, shape)) { if (sec.defines) { delete sec.defines[name]; if (!Object.keys(sec.defines).length) delete sec.defines; } }
    else sec.defines = { ...sec.defines, [name]: shape };
    return { sheet: sh };
  }
  clearOcc(sh.sections); clearPart(sh.sections);
  if (scope === 'song') {
    const wider = voicingFor(name, { ...ctx, defines: {} });
    if (same(wider, shape)) delete sh.defines[name]; else sh.defines[name] = shape;
    return { sheet: sh };
  }
  delete sh.defines[name];
  const usual = voicingFor(name, { ...ctx, defines: {}, prefs: {} });
  return { sheet: sh, pref: same(usual, shape) ? null : shapeKey(shape) };
}
