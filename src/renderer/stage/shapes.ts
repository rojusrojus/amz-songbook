// Chord shapes on the stage and in the editor: which shape to draw for a chord, and saving "all my songs" choices.
import type { BarSheet } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import type { ChordShape, SongMeta } from '../../shared/model';
import type { ChordEvent } from '../../shared/playback';
import { chooseShape, shapeAt, shapeChoices, shapeKey } from '../../shared/shapes';
import type { VoicingContext } from '../../shared/voicings';

export { shapeAt };

export const shapeCtx = (meta: SongMeta, sheet: BarSheet, prefs?: Record<string, string>): VoicingContext =>
  ({ tuning: meta.tuning, chordsAreShapes: meta.chordsAreShapes, defines: sheet.defines, prefs: prefs ?? {} });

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

/** The chord popup's ‹ ›: step to the next shape and save it for that chord in the whole song (as the chord panel's arrows). */
export function songShapeStepper(sheet: BarSheet, ctx: VoicingContext, apply: (next: BarSheet) => void) {
  return {
    step: (name: string, current: ChordShape | null, dir: 1 | -1) => {
      const next = stepShape(name, ctx, current, dir);
      if (next) apply(chooseShape(sheet, ctx, name, next, 'song', { s: 0, r: 0, bar: 0, chord: 0 }).sheet);
      return next;
    },
  };
}
