import { describe, expect, it } from 'vitest';
import { parseBarSheet, serializeBarSheet } from '../src/shared/bars';
import { buildBarTimeline, chordEventsAround } from '../src/shared/playback';
import { chooseShape, isBarre, shapeAt, shapeChoices, shapeFromKey, shapeKey, shapeScope } from '../src/shared/shapes';
import { spotShapeStepper, stepShape } from '../src/renderer/stage/shapes';
import type { VoicingContext } from '../src/shared/voicings';

const SONG = `{time: 4/4}
{x_bars: 1}
{start_of_verse: Verse}
| [G]one | [C]two | [G]three |
{end_of_verse}
{start_of_chorus: Chorus}
| [G]la | [D]la |
{end_of_chorus}
`;
const ctx = (over: Partial<VoicingContext> = {}): VoicingContext => ({ tuning: 'E A D G B E', chordsAreShapes: false, defines: {}, ...over });
const BARRE_G = shapeFromKey('355433')!;
const OPEN_G = shapeAt('G', ctx())!;
const where = (s: number, bar: number) => ({ s, r: 0, bar, chord: 0 });
const keyAt = (src: string, s: number, bar: number, c = ctx()) => {
  const sh = parseBarSheet(src); const ch = sh.sections[s].rows[0].bars[bar].chords[0];
  return shapeKey(shapeAt(ch.name, { ...c, defines: sh.defines }, { occ: ch.shape, section: sh.sections[s] })!);
};

describe('chord shapes: here, this part, this song, all my songs', () => {
  it('keys round-trip, frets 10 and up with dots; barre vs open', () => {
    expect(shapeKey(BARRE_G)).toBe('355433');
    expect(shapeKey(shapeFromKey('x.10.12.12.12.10')!)).toBe('x.10.12.12.12.10');
    expect(shapeFromKey('x.10.12.12.12.10')!.baseFret).toBe(10);
    expect(isBarre(BARRE_G)).toBe(true);
    expect(isBarre(OPEN_G)).toBe(false);
    expect(isBarre(shapeFromKey('x24432'))).toBe(true); // Bm
    expect(shapeChoices('G', ctx()).map(shapeKey)).toContain('355433');
  });

  it('this chord only: written as [G~355433], only that G changes', () => {
    const sh = parseBarSheet(SONG);
    const r = chooseShape(sh, ctx(), 'G', BARRE_G, 'here', where(0, 2));
    const text = serializeBarSheet(r.sheet);
    expect(text).toContain('| [G]one | [C]two | [G~355433]three |');
    expect(keyAt(text, 0, 2)).toBe('355433');
    expect(keyAt(text, 0, 0)).toBe(shapeKey(OPEN_G));
    expect(shapeScope('G', ctx(), { occ: '355433' })).toBe('here');
    // Its beat and shape together
    expect(parseBarSheet('{x_bars: 1}\n| [C]a [G@3~355433]b |\n').sections[0].rows[0].bars[0].chords[1]).toMatchObject({ name: 'G', beat: 2, shape: '355433' });
  });

  it('this part: {x_define} in the section; the other part keeps the usual shape; picking the usual removes it', () => {
    const sh = parseBarSheet(SONG);
    const r = chooseShape(sh, ctx(), 'G', BARRE_G, 'part', where(1, 0));
    const text = serializeBarSheet(r.sheet);
    expect(text).toMatch(/\{start_of_chorus: Chorus\}\n\{x_define: G base-fret 1 frets 3 5 5 4 3 3\}/);
    expect(keyAt(text, 1, 0)).toBe('355433');
    expect(keyAt(text, 0, 0)).toBe(shapeKey(OPEN_G));
    const back = chooseShape(parseBarSheet(text), ctx(), 'G', OPEN_G, 'part', where(1, 0));
    expect(serializeBarSheet(back.sheet)).not.toContain('x_define');
  });

  it('a wider choice clears narrower ones for that chord, so you see what you picked', () => {
    let sh = chooseShape(parseBarSheet(SONG), ctx(), 'G', BARRE_G, 'here', where(0, 0)).sheet;
    sh = chooseShape(sh, ctx(), 'G', BARRE_G, 'part', where(1, 0)).sheet;
    const r = chooseShape(sh, ctx(), 'G', OPEN_G, 'song', where(0, 0));
    const text = serializeBarSheet(r.sheet);
    expect(text).not.toContain('~355433');
    expect(text).not.toContain('x_define');
  });

  it('all my songs: a preference per tuning, used where the song has no choice of its own', () => {
    const sh = parseBarSheet(SONG);
    const r = chooseShape(sh, ctx(), 'G', BARRE_G, 'all', where(0, 0));
    expect(r.pref).toBe('355433');
    const withPref = ctx({ prefs: { G: '355433' } });
    expect(keyAt(serializeBarSheet(r.sheet), 0, 0, withPref)).toBe('355433');
    expect(shapeScope('G', withPref, {})).toBe('all');
    // A song's own choice wins over the preference
    const own = chooseShape(sh, withPref, 'G', OPEN_G, 'song', where(0, 0)).sheet;
    expect(keyAt(serializeBarSheet(own), 0, 0, withPref)).toBe(shapeKey(OPEN_G));
    // Picking the usual shape for all songs removes the preference
    expect(chooseShape(sh, withPref, 'G', OPEN_G, 'all', where(0, 0)).pref).toBeNull();
  });

  it('playback events carry each chord’s own shape and its part', () => {
    const text = serializeBarSheet(chooseShape(parseBarSheet(SONG), ctx(), 'G', BARRE_G, 'here', where(0, 2)).sheet);
    const tl = buildBarTimeline(parseBarSheet(text), '4/4');
    expect(chordEventsAround(tl, 8.5).current).toMatchObject({ name: 'G', section: 0, shape: '355433' });
    expect(chordEventsAround(tl, 12.5).current).toMatchObject({ name: 'G', section: 1 });
    expect(chordEventsAround(tl, 4.5).next).toMatchObject({ shape: '355433' });
  });
});

import { barreFret, roman } from '../src/shared/shapes';
describe('barre marks', () => {
  it('the fret of a barre shape, none for open or partial shapes', () => {
    expect(barreFret({ frets: [3, 5, 5, 4, 3, 3], baseFret: 3 })).toBe(3);
    expect(barreFret({ frets: [-1, 1, 3, 3, 3, 1], baseFret: 1 })).toBe(1);
    expect(barreFret({ frets: [3, 2, 0, 0, 0, 3], baseFret: 1 })).toBeNull();
    expect(barreFret({ frets: [-1, -1, 0, 2, 3, 2], baseFret: 1 })).toBeNull();
    expect(barreFret(null)).toBeNull();
    expect(roman(3)).toBe('III'); expect(roman(7)).toBe('VII');
  });
});

describe('stepping shapes from the chord popup', () => {
  const ctx: VoicingContext = { tuning: 'E A D G B E', chordsAreShapes: true, defines: {}, prefs: {} };
  it('next and previous go round the usual shapes', () => {
    const opts = shapeChoices('G', ctx);
    expect(opts.length).toBeGreaterThan(2);
    expect(shapeKey(stepShape('G', ctx, opts[0], 1)!)).toBe(shapeKey(opts[1]));
    expect(shapeKey(stepShape('G', ctx, opts[0], -1)!)).toBe(shapeKey(opts[opts.length - 1]));
    expect(shapeKey(stepShape('G', ctx, opts[opts.length - 1], 1)!)).toBe(shapeKey(opts[0]));
  });
  it('a shape of its own counts as the first; next goes to the usual one', () => {
    const own = shapeFromKey('3x0033')!;
    expect(shapeKey(stepShape('G', ctx, own, 1)!)).toBe(shapeKey(shapeChoices('G', ctx)[0]));
  });
  it('saved for that one chord in that spot: every other G keeps its shape', () => {
    const sheet = parseBarSheet(SONG);
    let saved = sheet;
    const stepper = spotShapeStepper(sheet, ctx, next => { saved = next; });
    const third = sheet.sections[0].rows[0].bars[2].chords[0]; // the verse's second G
    const r = stepper.step('G', shapeChoices('G', ctx)[0], 1, third)!;
    expect(r.spot).toEqual({ s: 0, r: 0, bar: 2, chord: 0 });
    const shown = (s: number, bar: number) => shapeKey(shapeAt('G', { ...ctx, defines: saved.defines }, { occ: saved.sections[s].rows[0].bars[bar].chords[0].shape, section: saved.sections[s] })!);
    expect(shown(0, 2)).toBe(shapeKey(r.shape));
    expect(shown(0, 0)).toBe(shapeKey(shapeChoices('G', ctx)[0]));
    expect(shown(1, 0)).toBe(shapeKey(shapeChoices('G', ctx)[0]));
    expect(serializeBarSheet(saved, '4/4')).not.toContain('{define: G');
    // The next step goes on from the saved spot (the song is read again after a save).
    let again = saved;
    const r2 = spotShapeStepper(saved, ctx, next => { again = next; }).step('G', r.shape, 1, r.spot)!;
    expect(shapeKey(shapeAt('G', ctx, { occ: again.sections[0].rows[0].bars[2].chords[0].shape })!)).toBe(shapeKey(r2.shape));
    expect(again.sections[0].rows[0].bars[0].chords[0].shape).toBeUndefined();
  });
  it('stepping back to the usual shape leaves no shape of its own there', () => {
    const sheet = parseBarSheet(SONG);
    let saved = sheet;
    const opts = shapeChoices('G', ctx);
    const r = spotShapeStepper(sheet, ctx, next => { saved = next; }).step('G', opts[1], -1, sheet.sections[1].rows[0].bars[0].chords[0])!;
    expect(shapeKey(r.shape)).toBe(shapeKey(opts[0]));
    expect(saved.sections[1].rows[0].bars[0].chords[0].shape).toBeUndefined();
  });
  it('a chord that is not in the song is not saved', () => {
    const sheet = parseBarSheet(SONG);
    let called = false;
    expect(spotShapeStepper(sheet, ctx, () => { called = true; }).step('G', null, 1, { name: 'G', beat: 0, at: 0 })).toBeNull();
    expect(called).toBe(false);
  });
});

describe('my own shapes (Chord wheel → Add to my shapes)', () => {
  it('are offered for that chord in any song with the tuning, right after the usual one; removing takes them away', async () => {
    const { setMyShape, shapeCtx } = await import('../src/renderer/stage/shapes');
    const mine = setMyShape(undefined, 'E A D G B E', 'G', '3x0003');
    expect(mine).toEqual({ 'E A D G B E': { G: ['3x0003'] } });
    // A song that didn't exist when the shape was added: same tuning → offered.
    const song = parseBarSheet(SONG);
    const meta = { tuning: 'E A D G B E', chordsAreShapes: false } as Parameters<typeof shapeCtx>[0];
    const opts = shapeChoices('G', shapeCtx(meta, song, {}, mine['E A D G B E'])).map(shapeKey);
    expect(opts[1]).toBe('3x0003');
    // Other tunings don't get it; adding twice keeps one; removing empties it.
    expect(shapeChoices('G', shapeCtx({ ...meta, tuning: 'D A D G B E' }, song, {}, mine['D A D G B E'])).map(shapeKey)).not.toContain('3x0003');
    expect(setMyShape(mine, 'E A D G B E', 'G', '3x0003')['E A D G B E'].G).toEqual(['3x0003']);
    expect(setMyShape(mine, 'E A D G B E', 'G', '3x0003', true)['E A D G B E']).toEqual({});
  });
});
