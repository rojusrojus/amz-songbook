// Chord shapes on the stage and in the editor: which shape to draw for a chord, and saving "all my songs" choices.
import type { BarSheet } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import type { ChordShape, SongMeta } from '../../shared/model';
import type { ChordEvent } from '../../shared/playback';
import { shapeAt } from '../../shared/shapes';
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
