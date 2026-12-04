import { describe, expect, it } from 'vitest';
import { parseBarSheet } from '../src/shared/bars';
import { barFill, buildBarTimeline, chordsAround, locateBeat, pickupFill, rowFills } from '../src/shared/playback';

// A 4/4 song: a line whose last word is held for 2 bars, then a 4-bar instrumental, then the next line.
const held = parseBarSheet(`{time: 4/4}
{x_bars: 1}
{start_of_verse: Verse}
| [G]made up words | [C]hold this | - |
| [G] | [D] | [Em] | [C] |
| [G]next line starts | [D]here |
{end_of_verse}
`);

describe('4/4: a held line and an instrumental never advance early', () => {
  const tl = buildBarTimeline(held, '4/4');
  it('bars and rows start where they should', () => {
    expect(tl.visits.map(v => v.startBeat)).toEqual([0, 4, 8, 12, 16, 20, 24, 28, 32]);
    expect(tl.groups.map(g => [g.rowIndex, g.start, g.end])).toEqual([[0, 0, 12], [1, 12, 28], [2, 28, 36]]);
    expect(tl.total).toBe(36);
  });
  it('at every eighth of a beat, the playing row and bar are never ahead of their time', () => {
    for (let b = 0; b < 36; b += 0.125) {
      const p = locateBeat(tl, b);
      const expectRow = b < 12 ? 0 : b < 28 ? 1 : 2;
      expect(p.rowIndex, `beat ${b}`).toBe(expectRow);
      expect(tl.visits[p.visit].startBeat).toBeLessThanOrEqual(b + 1e-9);
      expect(b - tl.visits[p.visit].startBeat).toBeLessThan(4);
      // The next row's words never start filling before its first bar.
      if (b < 28) expect(rowFills(tl, locateBeat(tl, b)).length).toBe(tl.rows[expectRow].ref.bars.length);
    }
  });
  it('the held bar keeps the line fully sung; the fill never runs into the next row', () => {
    const p = locateBeat(tl, 10); // inside the held bar (bar 3 of row 1)
    expect(p.bar).toBe(2);
    expect(rowFills(tl, p)).toEqual([1, 1, 1]);
    const late = locateBeat(tl, 27.9); // last beat of the instrumental
    expect(late.rowIndex).toBe(1);
    expect(late.nextRowIndex).toBe(2);
  });
  it('chords hold through rests; diagrams show the current and next chord', () => {
    expect(chordsAround(tl, 9)).toEqual({ current: 'C', next: 'G' }); // held C during the rest bar
    expect(chordsAround(tl, 13)).toEqual({ current: 'G', next: 'D' });
    expect(chordsAround(tl, 27)).toEqual({ current: 'C', next: 'G' });
  });
});

describe('3/4 and 6/8', () => {
  const waltz = parseBarSheet(`{time: 3/4}
{x_bars: 1}
| [D]made up | [A]words in | [D]three [G@3]time |
`);
  const tl = buildBarTimeline(waltz, '3/4');
  it('3/4: a bar is 3 beats; a chord on beat 3 is at beat 2 of the bar', () => {
    expect(tl.visits.map(v => [v.startBeat, v.beats])).toEqual([[0, 3], [3, 3], [6, 3]]);
    expect(tl.events.map(e => [e.beat, e.name])).toEqual([[0, 'D'], [3, 'A'], [6, 'D'], [8, 'G']]);
    expect(locateBeat(tl, 8.5)).toMatchObject({ bar: 2, beatInBar: 2.5 });
  });
  it('3/4: the fill reaches the G syllable on beat 3', () => {
    const bar = waltz.sections[0].rows[0].bars[2];
    const g = bar.chords.find(c => c.name === 'G')!;
    expect(barFill(bar, 2, 3)).toBeCloseTo(g.at / bar.lyric.length);
  });
  it('6/8: two beats per bar', () => {
    const t = buildBarTimeline(parseBarSheet('{time: 6/8}\n{x_bars: 1}\n| [Em]one | [C]two |\n'), '6/8');
    expect(t.visits.map(v => v.startBeat)).toEqual([0, 2]);
  });
});

describe('fill, pickups and repeats', () => {
  it('a chord on beat 3 is reached exactly on beat 3', () => {
    const bar = { lyric: 'made up words here', chords: [{ name: 'G', beat: 0, at: 0 }, { name: 'D', beat: 2, at: 8 }] };
    expect(barFill(bar, 0, 4)).toBe(0);
    expect(barFill(bar, 2, 4)).toBeCloseTo(8 / 18);
    expect(barFill(bar, 1, 4)).toBeCloseTo(4 / 18);
    expect(barFill(bar, 4, 4)).toBe(1);
  });
  it('a pickup fills in the beat before its bar line', () => {
    const sh = parseBarSheet('{x_bars: 1}\n| [G]first | - |\nand | [C]then |\n');
    const tl = buildBarTimeline(sh, '4/4');
    expect(pickupFill(tl, 1, 6.5)).toBe(0);
    expect(pickupFill(tl, 1, 7.5)).toBe(0.5);
    expect(pickupFill(tl, 1, 8)).toBe(1);
    expect(locateBeat(tl, 7.5).rowIndex).toBe(0); // still the first row: the next row has not started
  });
  it('row x2 and section {repeat} expand in time', () => {
    const sh = parseBarSheet('{x_bars: 1}\n{start_of_chorus: Chorus}\n{repeat: 2}\n| [G] | [C] | x2\n| [D]words |\n{end_of_chorus}\n');
    const tl = buildBarTimeline(sh, '4/4');
    expect(tl.total).toBe((2 * 2 + 1) * 2 * 4);
    expect(tl.groups.map(g => g.rowIndex)).toEqual([0, 1, 0, 1]);
    expect(locateBeat(tl, 9)).toMatchObject({ rowIndex: 0, pass: 1, passes: 2 });
  });
});

describe('rows that are shown but not played', () => {
  const sh = parseBarSheet(`{x_bars: 1}
{start_of_verse: Verse}
| [G]made up | [C]words |
{start_of_tab}
e|---3---|
{end_of_tab}
| - | - | - | - |
{x_skip}
| a comment line that is not sung |
| [D]last | [G]line |
{end_of_verse}
{start_of_part: Alternative}
{x_skip_section}
| [Em]other | [C]ending |
{end_of_part}
`);
  const tl = buildBarTimeline(sh, '4/4');
  it('a tab without chords, a skipped row and a skipped section take no time', () => {
    expect(tl.groups.map(g => tl.rows[g.rowIndex].ref.bars[0].lyric || tl.rows[g.rowIndex].ref.bars[0].chords[0]?.name)).toEqual(['made up ', 'last ']);
    expect(tl.total).toBe(16);
    expect(tl.rows.length).toBe(5); // all still shown
  });
  it('the marks survive saving', async () => {
    const { serializeBarSheet: ser, parseBarSheet: parse } = await import('../src/shared/bars');
    const text = ser(sh);
    expect(text).toContain('{x_skip}');
    expect(text).toContain('{x_skip_section}');
    expect(buildBarTimeline(parse(text), '4/4').total).toBe(16);
  });
  it('a tab row marked to play takes its bars', async () => {
    const { setRowPlay } = await import('../src/shared/rhythmOps');
    expect(buildBarTimeline(setRowPlay(sh, { s: 0, r: 1 }, true), '4/4').total).toBe(32);
  });
});

describe('stop marker', async () => {
  const { stopBeat } = await import('../src/shared/playback');
  const { setRowStop } = await import('../src/shared/rhythmOps');
  const { serializeBarSheet: ser, parseBarSheet: parse } = await import('../src/shared/bars');
  const sh = setRowStop(parse('{x_bars: 1}\n| [G]one | [C]two |\n| [D]three |\n| [Em]four |\n'), { s: 0, r: 1 }, true);
  const tl = buildBarTimeline(sh, '4/4');
  it('playback from the top ends after the marked row; starting below it plays to the end', () => {
    expect(stopBeat(tl, 0)).toBe(12);
    expect(stopBeat(tl, 12)).toBe(16);
  });
  it('the marker is saved as {x_stop}', () => {
    const text = ser(sh);
    expect(text).toContain('{x_stop}\n| [D]three |');
    expect(stopBeat(buildBarTimeline(parse(text), '4/4'), 0)).toBe(12);
  });
});

describe('start marker', async () => {
  const { stopBeat } = await import('../src/shared/playback');
  const { setRowStart, setRowStop } = await import('../src/shared/rhythmOps');
  const { serializeBarSheet: ser, parseBarSheet: parse } = await import('../src/shared/bars');
  const base = parse('{x_bars: 1}\n| a description line |\n| [G]one | [C]two |\n| [D]three |\n| [Em]four |\n');
  const sh = setRowStart(base, { s: 0, r: 1 }, true);
  const tl = buildBarTimeline(sh, '4/4');
  it('rows above the start are shown but not played; the song begins at beat 0 on the start row', () => {
    expect(tl.rows.length).toBe(4);
    expect(tl.groups.map(g => g.rowIndex)).toEqual([1, 2, 3]);
    expect(tl.groups[0].start).toBe(0);
    expect(tl.total).toBe(16);
  });
  it('one start per song: setting it again moves it', () => {
    const moved = setRowStart(sh, { s: 0, r: 2 }, true);
    expect(moved.sections[0].rows.filter(r => r.start).length).toBe(1);
    expect(buildBarTimeline(moved, '4/4').groups.map(g => g.rowIndex)).toEqual([2, 3]);
    expect(buildBarTimeline(setRowStart(sh, { s: 0, r: 1 }, false), '4/4').groups[0].rowIndex).toBe(0);
  });
  it('saved as {x_start}; {start_of_song} and {end_of_song} are read as start and stop', () => {
    expect(ser(sh)).toContain('{x_start}\n| [G]one');
    expect(buildBarTimeline(parse(ser(sh)), '4/4').total).toBe(16);
    const cp = parse('{x_bars: 1}\n| intro words |\n{start_of_song}\n| [G]one |\n| [D]two |\n{end_of_song}\n| [C]after |\n');
    const t = buildBarTimeline(cp, '4/4');
    expect(t.groups[0].rowIndex).toBe(1);
    expect(stopBeat(t, 0)).toBe(8);
  });
  it('start and stop together play just that part', () => {
    const t = buildBarTimeline(setRowStop(sh, { s: 0, r: 2 }, true), '4/4');
    expect(stopBeat(t, 0)).toBe(12);
  });
});

describe('text in (brackets) is not sung', async () => {
  const { isPlayed, parseBarSheet: parse, serializeBarSheet: ser } = await import('../src/shared/bars');
  it('a row that is all (brackets) and has no chords takes no time; marking it to play keeps it', async () => {
    const sh = parse('{x_bars: 1}\n| [G]one | [C]two |\n| (let it ring, slower) |\n| [D]three |\n');
    expect(isPlayed(sh.sections[0].rows[1])).toBe(false);
    expect(buildBarTimeline(sh, '4/4').total).toBe(12);
    const { setRowPlay } = await import('../src/shared/rhythmOps');
    const on = setRowPlay(sh, { s: 0, r: 1 }, true);
    expect(ser(on)).toContain('{x_play}');
    expect(buildBarTimeline(parse(ser(on)), '4/4').total).toBe(16);
  });
  it('a row with chords and (brackets) still plays', () => {
    const sh = parse('{x_bars: 1}\n| [Am](hum) | [G] |\n');
    expect(buildBarTimeline(sh, '4/4').total).toBe(8);
  });
  it('the fill skips (asides) inside a sung line', () => {
    const bar = { lyric: 'ab (ooh) cd', chords: [] };
    // 6 sung characters: "ab " + " cd" over 4 beats
    expect(barFill(bar, 0, 4)).toBe(0);
    const f = barFill(bar, (3 / 6) * 4, 4) * bar.lyric.length; // "ab " sung → straight past "(ooh)"
    expect(f).toBe(8);
    expect(barFill(bar, 4, 4)).toBe(1);
    expect(barFill({ lyric: 'plain words', chords: [] }, 2, 4)).toBeCloseTo(0.5);
  });
});
