import { describe, expect, it } from 'vitest';
import { parseBarSheet } from '../src/shared/bars';
import { applyLearned, barsFromTaps, rebuildRow, suggestBpm, type Tap } from '../src/shared/learn';

// A recorded tap sequence at 75 BPM in 4/4 (a bar = 3200 ms), with up to ±40 ms of human jitter:
// row 1: 3 bars (the last word held a whole bar); row 2: a 2-beat bar, then 2 bars; row 3: 1 bar, then stop.
const jitter = [12, -35, 28, -8, 40, -22, 5, -40, 18];
const plan: [number, boolean][] = [[4, true], [4, false], [4, false], [2, true], [4, false], [4, false], [4, true]];
const taps: Tap[] = []; let t = 1000;
plan.forEach(([beats, newRow], i) => { taps.push({ t: t + jitter[i], newRow }); t += beats * 800; });
const end = t + 25;

describe('learn timing from taps', () => {
  it('suggests the BPM from the taps', () => {
    expect(suggestBpm(taps, 4)).toBe(75);
  });
  it('builds rows of bars snapped to the beat grid (a short bar stays short)', () => {
    expect(barsFromTaps(taps, end, 75, 4)).toEqual([[4, 4, 4], [2, 4, 4], [4]]);
  });
  it('a far-away stop does not make the last bar huge', () => {
    expect(barsFromTaps(taps, end + 60000, 75, 4).at(-1)).toEqual([4]);
  });
  it('rebuilds rows: chords keep their bars; extra bars become held bars; a short bar gets (2)', () => {
    const sheet = parseBarSheet('{x_bars: 1}\n| [G]made up | [C]words |\n| [D]more [A]words |\n| [Em]end |\n');
    const next = applyLearned(sheet, barsFromTaps(taps, end, 75, 4), 4);
    const [r1, r2] = next.sections[0].rows;
    expect(r1.bars.map(b => [b.chords.map(c => c.name), b.lyric])).toEqual([[['G'], 'made up '], [['C'], 'words '], [[], '']]);
    expect(r2.bars[0]).toMatchObject({ beats: 2, chords: [{ name: 'D', beat: 0 }, { name: 'A', beat: 1 }] });
    expect(r2.bars.length).toBe(3);
  });
  it('fewer bars than before: the content is squeezed in proportionally', () => {
    const row = parseBarSheet('{x_bars: 1}\n| [G]a | [C]b | [D]c | [E]d |\n').sections[0].rows[0];
    const r = rebuildRow(row, [4, 4], 4);
    expect(r.bars.map(b => b.chords.map(c => `${c.name}@${c.beat}`))).toEqual([['G@0', 'C@2'], ['D@0', 'E@2']]);
  });
});
