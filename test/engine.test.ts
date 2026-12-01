import { describe, expect, it } from 'vitest';
import { parseChordPro } from '../src/shared/chordpro';
import { beatsPerBar, buildTimeline, chordTimes, fillFraction, locate, segmentFills, tapTempo } from '../src/shared/timing';
import { searchVoicing, tuningMidi, uniformShift, voicingFor } from '../src/shared/voicings';
import { bestTake, csvToTakes, localStamp, takesToCsv } from '../src/shared/takes';
import type { Take } from '../src/shared/model';

const sheet = parseChordPro(`{start_of_verse: Verse}
[Am]One [G]two [C]three
no chords here
{bars: 4}
[F]long [G]line
{end_of_verse}`);

describe('timing', () => {
  const meta = { timeSignature: '4/4' as const, barOverrides: {} };
  const tl = buildTimeline(sheet.sections, meta);

  it('1 bar per chord, 2 bars without chords, {bars} overrides', () => {
    expect(tl.map(t => t.bars)).toEqual([3, 2, 4]);
    expect(tl.map(t => t.startBeat)).toEqual([0, 12, 20]);
  });

  it('at 70 BPM in 4/4 each chord lands on the downbeat of its bar', () => {
    const bar = (60 / 70) * 4;
    chordTimes(tl[0], 70).forEach((t, k) => expect(t).toBeCloseTo(k * bar, 9));
    // 4 bars over 2 chords: each chord gets 2 bars.
    expect(chordTimes(tl[2], 70)[1]).toBeCloseTo(2 * bar, 9);
  });

  it('metadata overrides beat the sheet', () => {
    const t = buildTimeline(sheet.sections, { ...meta, barOverrides: { 's0.l2': 2 } });
    expect(t[2].bars).toBe(2);
  });

  it('karaoke fill reaches each chord syllable on its downbeat', () => {
    const xs = [0, 0.3, 0.6];
    expect(fillFraction(tl[0], 0, xs)).toBe(0);
    expect(fillFraction(tl[0], 4, xs)).toBeCloseTo(0.3);
    expect(fillFraction(tl[0], 8, xs)).toBeCloseTo(0.6);
    expect(fillFraction(tl[0], 2, xs)).toBeCloseTo(0.15);
    expect(fillFraction(tl[0], 12, xs)).toBe(1);
    expect(fillFraction(tl[1], 4, [0])).toBeCloseTo(0.5);
  });

  it('per-segment fill: a chord segment starts filling on its downbeat', () => {
    expect(segmentFills(tl[0], 0)).toEqual([0, 0, 0]);
    expect(segmentFills(tl[0], 2)).toEqual([0.5, 0, 0]);
    expect(segmentFills(tl[0], 4)).toEqual([1, 0, 0]);
    expect(segmentFills(tl[0], 10)).toEqual([1, 1, 0.5]);
    expect(segmentFills(tl[1], 6)).toEqual([0.75]);
  });

  it('locates the line at a beat, time signatures, tap tempo', () => {
    expect(locate(tl, 13)).toEqual({ index: 1, beatInLine: 1 });
    expect(beatsPerBar('3/4')).toBe(3);
    expect(beatsPerBar('6/8')).toBe(2);
    expect(tapTempo([0, 857, 1714, 2571])).toBe(70);
    expect(tapTempo([0, 5000])).toBeNull();
  });
});

describe('voicings', () => {
  it('knows tunings', () => {
    expect(tuningMidi('D A D F# B E')).toEqual([38, 45, 50, 54, 59, 64]);
    expect(uniformShift('D G C F A D')).toBe(-2);
    expect(uniformShift('D A D F# B E')).toBeNull();
  });

  it('standard tuning uses the open library', () => {
    expect(voicingFor('C', { tuning: 'E A D G B E', chordsAreShapes: true, defines: {} })!.frets).toEqual([-1, 3, 2, 0, 1, 0]);
    expect(voicingFor('F#m', { tuning: 'E A D G B E', chordsAreShapes: true, defines: {} })).toEqual({ frets: [2, 4, 4, 2, 2, 2], baseFret: 1 });
    expect(voicingFor('Cm7', { tuning: 'E A D G B E', chordsAreShapes: true, defines: {} })!.frets).toEqual([-1, 3, 5, 3, 4, 3]);
  });

  it('How Low (D A D F# B E) gets shapes for the real strings, not standard ones', () => {
    const ctx = { tuning: 'D A D F# B E', chordsAreShapes: true, defines: {} };
    const d = voicingFor('D', ctx)!;
    expect(d.frets).not.toEqual([-1, -1, 0, 2, 3, 2]);
    const strings = tuningMidi(ctx.tuning);
    const notes = d.frets.map((f, i) => (f < 0 ? null : (strings[i] + f) % 12)).filter(n => n !== null);
    expect(new Set(notes)).toEqual(new Set([2, 6, 9])); // D F# A only
    expect(Math.min(...d.frets.map((f, i) => (f < 0 ? 99 : strings[i] + f))) % 12).toBe(2); // D in the bass
    expect(searchVoicing('Bm', strings)).not.toBeNull();
  });

  it('whole step down: chord names are shapes; concert-pitch sheets are moved to shapes', () => {
    const shapes = { tuning: 'D G C F A D', chordsAreShapes: true, defines: {} };
    expect(voicingFor('G', shapes)!.frets).toEqual([3, 2, 0, 0, 0, 3]);
    expect(voicingFor('F', { ...shapes, chordsAreShapes: false })!.frets).toEqual([3, 2, 0, 0, 0, 3]); // sounds F, played as G shape
  });

  it('custom {define} wins', () => {
    const def = { frets: [1, -1, 3, 2, 1, 3], baseFret: 1 };
    expect(voicingFor('F9', { tuning: 'E A D G B E', chordsAreShapes: true, defines: { F9: def } })).toBe(def);
  });
});

describe('takes CSV', () => {
  it('round-trips with notes that need quoting, and picks the best take', () => {
    const takes: Take[] = [
      { take: 1, start: '2026-12-01T19:31:05-07:00', durationSec: 245, spot: 'fireplace room', rating: 'flubbed', note: 'bridge rushed, "oops"' },
      { take: 2, start: '2026-12-01T19:40:00-07:00', durationSec: 250, spot: 'fireplace room', rating: 'keeper', note: '' },
      { take: 3, start: '2026-12-01T19:50:00-07:00', durationSec: 251, spot: 'fireplace room', rating: 'ok', note: 'dog barked' },
    ];
    const back = csvToTakes(takesToCsv(takes));
    expect(back).toEqual(takes);
    expect(bestTake(back)!.take).toBe(2);
  });
  it('stamps local time with the offset', () => {
    expect(localStamp(new Date())).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  });
});
