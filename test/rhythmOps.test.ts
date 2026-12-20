import { describe, expect, it } from 'vitest';
import { parseBarSheet, serializeBarSheet } from '../src/shared/bars';
import { addBar, History, insertInstrumental, joinWithNext, moveChord, removeBar, setBarBeats, setRowRepeat, setSectionRepeat, shiftLyricStart, splitRow } from '../src/shared/rhythmOps';

const base = parseBarSheet(`{x_bars: 1}
{start_of_verse: Verse}
| [G]made up words | [C]here we go |
| [D]another line |
{end_of_verse}
{start_of_chorus: Chorus}
| [Em]sing | [C]it |
{end_of_chorus}
`);
const a = { s: 0, r: 0 };
const bars = (sh: typeof base, r = 0, s = 0) => sh.sections[s].rows[r].bars.map(b => `${b.chords.map(c => c.name).join('')}:${b.lyric}`);

describe('rhythm editor operations', () => {
  it('add and remove bars (removing keeps words and chords)', () => {
    const x = addBar(base, a, 0, 'after');
    expect(bars(x)).toEqual(['G:made up words ', ':', 'C:here we go ']);
    expect(bars(removeBar(x, a, 1, 4))).toEqual(bars(base));
    expect(bars(removeBar(base, a, 1, 4))).toEqual(['GC:made up words here we go ']);
    expect(base.sections[0].rows[0].bars.length).toBe(2); // the original is untouched
  });
  it('split a row at a bar and join it back', () => {
    const x = splitRow(base, a, 1);
    expect(x.sections[0].rows.length).toBe(3);
    expect(bars(x, 1)).toEqual(['C:here we go ']);
    expect(bars(joinWithNext(x, a))).toEqual(bars(base));
  });
  it('insert an instrumental row with the chords of a chosen section', () => {
    const x = insertInstrumental(base, { s: 0, r: 1 }, 1);
    expect(bars(x, 2)).toEqual(['Em:', 'C:']);
  });
  it('drag a chord to another beat and bar; it is written with @', () => {
    const x = moveChord(base, a, { bar: 1, chord: 0 }, { bar: 0, beat: 1 }, 4);
    expect(x.sections[0].rows[0].bars[0].chords.map(c => [c.name, c.beat])).toEqual([['G', 0], ['C', 1]]);
    expect(serializeBarSheet(x)).toContain('[C@2]');
  });
  it('move where the words of a bar start (and to/from the pickup)', () => {
    const later = shiftLyricStart(base, a, 1, -1); // "words" moves into bar 2: the words of bar 2 start earlier in the text
    expect(bars(later)).toEqual(['G:made up ', 'C:words here we go ']);
    const earlier = shiftLyricStart(later, a, 1, 1);
    expect(bars(earlier)).toEqual(bars(base));
    const pickup = shiftLyricStart(parseBarSheet('{x_bars: 1}\n| and [G]then |\n'), a, 0, 1);
    expect(pickup.sections[0].rows[0].pickup?.text).toBe('and ');
  });
  it('bar length and repeats', () => {
    expect(setBarBeats(base, a, 1, 2, 4).sections[0].rows[0].bars[1].beats).toBe(2);
    expect(serializeBarSheet(setRowRepeat(base, a, 3))).toContain('| x3');
    expect(serializeBarSheet(setSectionRepeat(base, 1, 2))).toContain('{repeat: 2}');
  });
  it('undo and redo', () => {
    const h = new History(base);
    h.push(addBar(h.present, a, 0, 'after'));
    h.push(setRowRepeat(h.present, a, 2));
    expect(h.present.sections[0].rows[0].repeat).toBe(2);
    h.undo(); expect(h.present.sections[0].rows[0].repeat).toBeUndefined();
    h.undo(); expect(h.present).toBe(base);
    expect(h.canUndo).toBe(false);
    h.redo(); h.redo(); expect(h.present.sections[0].rows[0].repeat).toBe(2);
    expect(h.canRedo).toBe(false);
  });
  it('typing in one row is one undo step; another row or another kind of edit starts a new one', () => {
    const h = new History('a');
    h.push('aH', 'row 0:0'); h.push('aHe', 'row 0:0'); h.push('aHey', 'row 0:0');
    h.undo(); expect(h.present).toBe('a');
    h.redo(); expect(h.present).toBe('aHey');
    h.push('aHey!', 'row 0:0'); // after a redo, typing again is its own step
    h.push('b', 'row 0:1'); h.push('bc', 'row 0:1');
    h.push('bc+bar');
    h.undo(); expect(h.present).toBe('bc');
    h.undo(); expect(h.present).toBe('aHey!');
    h.undo(); expect(h.present).toBe('aHey');
  });
});

describe('editing from a click in the words', async () => {
  const { setChordAt, setChordBeat, splitBarAt, mergeWithPrevious, beatForChar } = await import('../src/shared/rhythmOps');
  it('a chord on a clicked word, on the beat its place suggests or a chosen beat', () => {
    const x = setChordAt(base, a, 0, 5, 'Em', 4); // "up" in "made up words"
    const c = x.sections[0].rows[0].bars[0].chords.find(c => c.name === 'Em')!;
    expect(c.at).toBe(5);
    expect(c.beat).toBe(beatForChar(base.sections[0].rows[0].bars[0], 5, 4));
    const y = setChordAt(base, a, 0, 5, 'Em', 4, 3);
    expect(y.sections[0].rows[0].bars[0].chords.map(c => [c.name, c.beat])).toEqual([['G', 0], ['Em', 3]]);
    expect(serializeBarSheet(y)).toContain('made [Em@4]up');
  });
  it('change the beat of a chord on its word', () => {
    const x = setChordBeat(setChordAt(base, a, 0, 5, 'Em', 4, 2), a, 0, 1, 1, 4);
    expect(x.sections[0].rows[0].bars[0].chords.map(c => [c.name, c.beat, c.at])).toEqual([['G', 0, 0], ['Em', 1, 5]]);
  });
  it('start a new bar at a clicked word, and join it back', () => {
    const x = splitBarAt(base, a, 0, 8, 4); // before "words"
    expect(bars(x)).toEqual(['G:made up ', ':words ', 'C:here we go ']);
    expect(bars(mergeWithPrevious(x, a, 1, 4))).toEqual(bars(base));
  });
});

describe('whole rows', async () => {
  const { insertRow, removeRow, replaceRow } = await import('../src/shared/rhythmOps');
  it('insert a row before or after, with its words over 2 bars', () => {
    const x = insertRow(base, a, 'after', 'brand new made up line');
    expect(x.sections[0].rows.length).toBe(3);
    expect(bars(x, 1)).toEqual([':brand new made ', ':up line ']);
    const y = insertRow(base, a, 'before');
    expect(bars(y, 0)).toEqual([':', ':']);
    expect(bars(y, 1)).toEqual(bars(base, 0));
  });
  it('delete a row; replace a row from bar notation', () => {
    expect(removeRow(base, a).sections[0].rows.length).toBe(1);
    const x = replaceRow(base, a, '| [Am]other made | [E@3]up words | - |', 4);
    expect(bars(x)).toEqual(['Am:other made ', 'E:up words ', ':']);
    expect(x.sections[0].rows[0].bars[1].chords[0].beat).toBe(2);
    expect(bars(replaceRow(base, a, '[D]no bar lines', 4))).toEqual(['D:no bar lines ']);
    expect(bars(replaceRow(base, a, 'typed without | a leading bar line', 4))).toEqual([':typed without ', ':a leading bar line ']);
  });
  it('editing a row with a pickup keeps the pickup (no bar added in front)', async () => {
    const { parseBarSheet, rowText } = await import('../src/shared/bars');
    const sh = parseBarSheet('{time: 4/4}\n{x_bars: 1}\n{start_of_verse: V}\nand | [G]slow water | [C]under the bridge |\n(2) oh [Am]my | [D]river |\n{end_of_verse}\n');
    const r0 = { s: 0, r: 0 }; const r1 = { s: 0, r: 1 };
    // What the row editor shows, with one word changed, saved back.
    const shown = rowText(sh.sections[0].rows[0], 4);
    expect(shown.startsWith('and |')).toBe(true);
    const x = replaceRow(sh, r0, shown.replace('slow', 'quiet'), 4);
    expect(x.sections[0].rows[0].pickup?.text.trim()).toBe('and');
    expect(bars(x)).toEqual(['G:quiet water ', 'C:under the bridge ']);
    // Its beats and chords stay too.
    const y = replaceRow(sh, r1, rowText(sh.sections[0].rows[1], 4).replace('river', 'river~'), 4);
    expect(y.sections[0].rows[1].pickup).toMatchObject({ beats: 2, chords: [{ name: 'Am' }] });
    expect(y.sections[0].rows[1].bars.length).toBe(1);
    // Starting with | removes the pickup on purpose.
    expect(replaceRow(sh, r0, '| [G]slow water | [C]under the bridge |', 4).sections[0].rows[0].pickup).toBeUndefined();
  });
});
