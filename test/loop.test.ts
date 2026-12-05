import { describe, expect, it } from 'vitest';
import { parseBarSheet } from '../src/shared/bars';
import { buildBarTimeline, loopFromBars } from '../src/shared/playback';

const tl = (cho: string) => buildBarTimeline(parseBarSheet(`{time: 4/4}\n{x_bars: 1}\n${cho}`), '4/4');
// rows: 0 = verse row 1 (3 bars), 1 = verse row 2 (2 bars), 2 = chorus row 1 (2 bars)
const SONG = tl(`{start_of_verse: Verse}
| [G]a | [C]b | [D]c |
| [Em]d | [C]e |
{end_of_verse}
{start_of_chorus: Chorus}
| [G]f | [D]g |
{end_of_chorus}
`);

describe('loop what you select', () => {
  it('one bar, bars in a row, across rows and parts', () => {
    expect(loopFromBars(SONG, { row: 0, bar: 1 }, { row: 0, bar: 1 }, 0)).toEqual({ from: 4, to: 8 });
    expect(loopFromBars(SONG, { row: 0, bar: 0 }, { row: 0, bar: 2 }, 0)).toEqual({ from: 0, to: 12 });
    expect(loopFromBars(SONG, { row: 0, bar: 2 }, { row: 2, bar: 0 }, 0)).toEqual({ from: 8, to: 24 });
  });

  it('selected backwards is the same', () => {
    expect(loopFromBars(SONG, { row: 2, bar: 0 }, { row: 0, bar: 2 }, 0)).toEqual({ from: 8, to: 24 });
  });

  it('a row played twice: the pass that is playing (or the next one)', () => {
    const t = tl('| [G]a | [C]b | x2\n| [D]c |\n');
    expect(loopFromBars(t, { row: 0, bar: 0 }, { row: 0, bar: 1 }, 0)).toEqual({ from: 0, to: 8 });
    expect(loopFromBars(t, { row: 0, bar: 0 }, { row: 0, bar: 1 }, 9)).toEqual({ from: 8, to: 16 });
    expect(loopFromBars(t, { row: 0, bar: 1 }, { row: 1, bar: 0 }, 0)).toEqual({ from: 12, to: 20 }); // runs on into row 2 from the last pass
  });

  it('a repeated section: the time through that is playing', () => {
    const t = tl('{start_of_chorus: C}\n{repeat: 2}\n| [G]a | [D]b |\n{end_of_chorus}\n');
    expect(loopFromBars(t, { row: 0, bar: 0 }, { row: 0, bar: 1 }, 10)).toEqual({ from: 8, to: 16 });
  });

  it('skipped rows inside are passed over; only skipped rows: nothing to loop', () => {
    const t = tl('| [G]a |\n{x_skip}\n| [C]b |\n| [D]c |\n');
    expect(loopFromBars(t, { row: 0, bar: 0 }, { row: 2, bar: 0 }, 0)).toEqual({ from: 0, to: 8 });
    expect(loopFromBars(t, { row: 1, bar: 0 }, { row: 1, bar: 0 }, 0)).toBeNull();
  });
});
