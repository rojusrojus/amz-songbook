// Chord shapes on the stage and in the editor: which shape to draw for a chord, and saving "all my songs" choices.
import type { BarSheet, ChordAt } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import type { ChordShape, SongMeta } from '../../shared/model';
import type { ChordEvent } from '../../shared/playback';
import { chooseShape, shapeAt, shapeChoices, shapeKey } from '../../shared/shapes';
import type { VoicingContext } from '../../shared/voicings';

export { shapeAt };

/**
 * Why a chord's other shapes can't be picked right now (null: they can). Shown where the ‹ › arrows would be, so
 * the arrows never seem to vanish for no reason.
 */
export function shapesOffReason(meta: Pick<SongMeta, 'transpose' | 'simplify'>, otherInstrument = false): string | null {
  if (otherInstrument) return 'Other shapes: only on the main guitar.';
  if (meta.transpose) return `Other shapes: not while the song is transposed (Key ${meta.transpose > 0 ? '+' : ''}${meta.transpose}). Set Key back to 0, or in Edit use Transpose → Write into sheet.`;
  if (meta.simplify) return 'Other shapes: not while Simplify chords is on. Turn it off, or in Edit use Simplify the sheet itself.';
  return null;
}

export const shapeCtx = (meta: SongMeta, sheet: BarSheet, prefs?: Record<string, string>, mine?: Record<string, string[]>): VoicingContext =>
  ({ tuning: meta.tuning, chordsAreShapes: meta.chordsAreShapes, defines: sheet.defines, prefs: prefs ?? {}, mine: mine ?? {} });

/** Settings.myShapes with a shape added to (or, with remove, taken from) a chord's own shapes for a tuning. */
export function setMyShape(all: Record<string, Record<string, string[]>> | undefined, tuning: string, name: string, key: string, remove = false) {
  const cur = { ...(all?.[tuning] ?? {}) };
  const list = (cur[name] ?? []).filter(k => k !== key);
  if (!remove) list.push(key);
  if (list.length) cur[name] = list; else delete cur[name];
  return { ...(all ?? {}), [tuning]: cur };
}

/** The shape for a chord as it is played (a timeline event): its own and its part's choices apply untransposed. */
export function shapeForEvent(e: ChordEvent, meta: SongMeta, sheet: BarSheet, ctx: VoicingContext): ChordShape | null {
  const name = displayChord(e.name, meta.transpose, meta.simplify);
  return shapeAt(name, ctx, name === e.name ? { occ: e.shape, section: sheet.sections[e.section] } : {});
}

/** Settings.shapePrefs with one chord's choice for a tuning set (a key) or removed (null). */
export function setShapePref(all: Record<string, Record<string, string>> | undefined, tuning: string, name: string, key: string | null) {
  const cur = { ...(all?.[tuning] ?? {}) };
  if (key) cur[name] = key; else delete cur[name];
  return { ...(all ?? {}), [tuning]: cur };
}

/**
 * The next (dir 1) or previous (dir -1) usual shape for a chord, starting from the shape shown now (a shape that is
 * not one of the usual ones counts as the first). Null when the chord has only one shape.
 */
export function stepShape(name: string, ctx: VoicingContext, current: ChordShape | null, dir: 1 | -1): ChordShape | null {
  const opts = shapeChoices(name, ctx);
  if (current && !opts.some(o => shapeKey(o) === shapeKey(current))) opts.unshift(current);
  if (opts.length < 2) return null;
  const i = Math.max(0, opts.findIndex(o => !!current && shapeKey(o) === shapeKey(current)));
  return opts[(i + dir + opts.length) % opts.length];
}

type Where = { s: number; r: number; bar: number; chord: number };
const chordAtSpot = (sheet: BarSheet, w: Where): ChordAt | undefined => {
  const row = sheet.sections[w.s]?.rows[w.r];
  return w.bar < 0 ? row?.pickup?.chords[w.chord] : row?.bars[w.bar]?.chords[w.chord];
};

/** Where a chord (the very object shown) is in the sheet: part, row, and bar (-1 = the row's pickup), chord. */
export function findChord(sheet: BarSheet, at: ChordAt): Where | null {
  for (const [s, sec] of sheet.sections.entries()) for (const [r, row] of sec.rows.entries()) {
    const k = row.pickup?.chords.indexOf(at) ?? -1;
    if (k >= 0) return { s, r, bar: -1, chord: k };
    for (const [bar, b] of row.bars.entries()) { const i = b.chords.indexOf(at); if (i >= 0) return { s, r, bar, chord: i }; }
  }
  return null;
}

/** A sheet where the chord at `where` has this shape of its own (none when it is what its part or the song gives). */
export function setShapeHere(sheet: BarSheet, ctx: VoicingContext, where: Where, shape: ChordShape): BarSheet {
  if (where.bar >= 0) return chooseShape(sheet, ctx, sheet.sections[where.s].rows[where.r].bars[where.bar].chords[where.chord].name, shape, 'here', where).sheet;
  const sh: BarSheet = JSON.parse(JSON.stringify(sheet));
  const sec = sh.sections[where.s];
  const c = sec.rows[where.r].pickup!.chords[where.chord];
  const wider = shapeAt(c.name, ctx, { section: sec });
  if (wider && shapeKey(wider) === shapeKey(shape)) delete c.shape; else c.shape = shapeKey(shape);
  return sh;
}

/**
 * The chord popup's ‹ ›: step to the next shape and save it for that chord in that one spot only; the same chord
 * elsewhere in the song keeps its shape. Without a spot (nothing to point at) it is not saved.
 */
export function spotShapeStepper(sheet: BarSheet, ctx: VoicingContext, apply: (next: BarSheet) => void) {
  return {
    step: (name: string, current: ChordShape | null, dir: 1 | -1, spot?: ChordAt | Where) => {
      const where = !spot ? null : 's' in spot ? spot : findChord(sheet, spot);
      if (!where || !chordAtSpot(sheet, where)) return null;
      const next = stepShape(name, ctx, current, dir);
      if (!next) return null;
      apply(setShapeHere(sheet, ctx, where, next));
      return { shape: next, spot: where };
    },
  };
}
