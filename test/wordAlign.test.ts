import { describe, expect, it } from 'vitest';
import { parseBarSheet, serializeBarSheet } from '../src/shared/bars';
import { expectedChords, type Alignment } from '../src/shared/chordAlign';
import { buildBarTimeline } from '../src/shared/playback';
import { applyWordFixes, matchWords, normWord, rowPlays, suggestWordFixes, timeToSongBeat } from '../src/shared/wordAlign';

const SPB = 0.5; // 120 BPM; the song starts at 2 s in the recording
const T0 = 2;

/** Check a sheet against words sung at given song beats ([word, beat] pairs, in order). */
function check(cho: string, sung: [string, number][]) {
  const sheet = parseBarSheet(cho); const tl = buildBarTimeline(sheet, '4/4');
  const exp = expectedChords(tl);
  const beats = Array.from({ length: Math.ceil(tl.total) + 8 }, (_, i) => T0 + i * SPB);
  // The chords were heard as written (step 2 found nothing): heard beat j = written beat j.
  const al: Alignment = { shift: 0, events: exp.map(e => ({ start: e.start, beats: e.beats, sim: 0.9 })), heardFrom: 0, heardTo: tl.total, matched: 1, score: 0 };
  const heard = sung.map(([text, b]) => ({ text, start: T0 + b * SPB, end: T0 + (b + 0.8) * SPB }));
  const plays = rowPlays(tl);
  const matched = matchWords(plays, heard, t => timeToSongBeat(t, beats, al, exp), tl.bpb);
  const fixes = suggestWordFixes(sheet, tl, plays, matched);
  return { sheet, fixes, matched, plays };
}
/** Words sung evenly through a span of beats. */
const spread = (text: string, from: number, to: number): [string, number][] => { const ws = text.split(' '); return ws.map((w, i) => [w, from + ((to - from) * i) / ws.length]); };

const SONG = `{x_bars: 1}
{start_of_verse: Verse}
| [G]slow water under the | [C]bridge tonight and | [D]carries the light |
| [Em]and the night | [D]goes on |
{end_of_verse}
`;

describe('listening, step 3: words in their bars', () => {
  it('sung as written: every word matched, no fixes', () => {
    const r = check(SONG, [...spread('slow water under the', 0, 4), ...spread('bridge tonight and', 4, 8), ...spread('carries the light', 8, 12), ...spread('and the night', 12, 16), ...spread('goes on', 16, 20)]);
    expect(r.matched.length).toBe(15);
    expect(r.fixes).toEqual([]);
  });

  it('“and” sung on the next bar, and a pickup sung before its row: both found, and applied', () => {
    const sung: [string, number][] = [
      ...spread('slow water under the', 0, 4), ['bridge', 4], ['tonight', 5.5],
      ['and', 7.9], // just before the bar line: counts as sung on beat 1 of bar 3
      ['carries', 8.6], ['the', 9.5], ['light', 10],
      ['and', 11.2], // the last beat of the row before: a pickup
      ['the', 12], ['night', 13], ['goes', 16], ['on', 17],
    ];
    const r = check(SONG, sung);
    expect(r.fixes.map(f => f.text)).toEqual(['Sung in other bars: “and” → bar 3', 'Sung in other bars: “and” → the pickup before the row']);
    const text = serializeBarSheet(applyWordFixes(r.sheet, r.fixes));
    expect(text).toContain('| [G]slow water under the | [C]bridge tonight | [D]and carries the light |');
    expect(text).toMatch(/and \| \[Em\]the night \| \[D\]goes on \|/);
    // Checked again against the same singing: nothing more to fix.
    expect(check(text, sung).fixes).toEqual([]);
  });

  it('misheard and missing words do not move anything they cannot vouch for', () => {
    const sung: [string, number][] = [
      ['slow', 0], ['waiter', 1], ['under', 2], // "water" misheard (still close enough), "the" not heard
      ['bridge', 3.6], // "bridge" sung early, but its neighbour "the" was not heard: no fix for that line
      ['tonight', 5.5], ['and', 7], ['carries', 8], ['the', 9.5], ['light', 10],
      ['and', 12], ['the', 12.8], ['night', 13], ['goes', 16], ['on', 17],
    ];
    expect(check(SONG, sung).fixes).toEqual([]);
  });

  it('a row sung twice: fixed when both times agree, a note when they differ', () => {
    const cho = `{x_bars: 1}
| [G]one two three | [C]four five | x2
`;
    const both = check(cho, [['one', 0], ['two', 1], ['three', 2], ['four', 4], ['five', 5.6], ['one', 8], ['two', 9], ['three', 10], ['four', 11.9], ['five', 13.5]]); // as written (11.9: just before the line = on it)
    expect(both.fixes.map(f => [f.kind, f.text, f.times])).toEqual([]);
    const later = `{x_bars: 1}
| [G]one two three four | [C]five | x2
`;
    const agree = check(later, [['one', 0], ['two', 1], ['three', 2], ['four', 4.1], ['five', 5], ['one', 8], ['two', 9], ['three', 10], ['four', 12], ['five', 13]]);
    expect(agree.fixes.map(f => [f.kind, f.text, f.times, f.agree])).toEqual([['words', 'Sung in other bars: “four” → bar 2', 2, 2]]);
    const differ = check(later, [['one', 0], ['two', 1], ['three', 2], ['four', 4.1], ['five', 5], ['one', 8], ['two', 9], ['three', 10], ['four', 11], ['five', 13]]);
    expect(differ.fixes.map(f => f.kind)).toEqual(['check']);
  });

  it('a word that carries a chord is not moved; the row gets a note instead', () => {
    const cho = `{x_bars: 1}
| [G]one two [D]three | [C]four five |
`;
    // "three" (carrying D on beat 3) sung in bar 2.
    const r = check(cho, [['one', 0], ['two', 1], ['three', 4.2], ['four', 5], ['five', 6]]);
    expect(r.fixes.map(f => f.kind)).toEqual(['check']);
  });

  it('spelling: accents and case do not matter (Lithuanian, Russian)', () => {
    expect(normWord('Širdis,')).toBe('sirdis');
    expect(normWord('Ąžuolas')).toBe('azuolas');
    expect(normWord('Ночь!')).toBe('ночь');
  });

  it('time to song beat follows the chord alignment: a held bar heard does not drag the words', () => {
    const sheet = parseBarSheet('{x_bars: 1}\n| [G]a | [C]b |\n'); const tl = buildBarTimeline(sheet, '4/4'); const exp = expectedChords(tl);
    // Heard: G for 8 beats (a bar longer), then C.
    const al: Alignment = { shift: 0, events: [{ start: 0, beats: 8, sim: 1 }, { start: 8, beats: 4, sim: 1 }], heardFrom: 0, heardTo: 12, matched: 1, score: 0 };
    const beats = Array.from({ length: 14 }, (_, i) => i * 0.5);
    expect(timeToSongBeat(4.0, beats, al, exp)).toBeCloseTo(4); // heard beat 8 = where C is written
    expect(timeToSongBeat(5.0, beats, al, exp)).toBeCloseTo(6);
    expect(timeToSongBeat(2.0, beats, al, exp)).toBeCloseTo(2); // the held G is squeezed into the written bar
  });
});
