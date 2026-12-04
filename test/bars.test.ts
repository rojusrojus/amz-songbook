import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isInstrumental, legacyToBars, loadBarSheet, parseBarSheet, parseRowLine, serializeBarSheet, splitWords, withTabsPlayed } from '../src/shared/bars';
import { parseChordPro } from '../src/shared/chordpro';
import { importSheet } from '../src/shared/importer';
import { buildBarTimeline } from '../src/shared/playback';
import { buildTimeline } from '../src/shared/timing';
import type { Sheet } from '../src/shared/model';

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

describe('bar notation', () => {
  it('reads pickups, @beats, rests, short bars and row repeats', () => {
    const r = parseRowLine('(2) and the | [G]made up [D@3]words | - | (2) [C] | x2', 4)!;
    expect(r.pickup).toEqual({ text: 'and the ', beats: 2, chords: [] });
    expect(r.bars[0]).toEqual({ lyric: 'made up words ', chords: [{ name: 'G', beat: 0, at: 0 }, { name: 'D', beat: 2, at: 8 }] });
    expect(r.bars[1]).toEqual({ lyric: '', chords: [] });
    expect(r.bars[2]).toEqual({ beats: 2, lyric: '', chords: [{ name: 'C', beat: 0, at: 0 }] });
    expect(r.repeat).toBe(2);
  });
  it('spreads chords without @ evenly; keeps spaces between bars', () => {
    const r = parseRowLine('| [G]made [C]up  | words |', 4)!;
    expect(r.bars[0].chords.map(c => c.beat)).toEqual([0, 2]);
    expect(r.bars[0].lyric).toBe('made up ');
    expect(r.bars.map(b => b.lyric).join('')).toBe('made up words ');
    expect(parseRowLine('| wa~ | ter |', 4)!.bars.map(b => b.lyric).join('')).toBe('water ');
  });
  it('round-trips a whole sheet (sections, repeats, notes, tabs, defines)', () => {
    const src = `{title: T}
{time: 3/4}
{x_bars: 1}
{define: F9 base-fret 1 frets 1 x 3 2 1 3}

{start_of_verse: Verse 1}
{comment: let it breathe}
and | [D]made up | [A@2]words | - |
{end_of_verse}

{start_of_chorus: Chorus}
{repeat: 2}
{start_of_tab}
e|---3---|
{end_of_tab}
| [G] | [C] | x2
{end_of_chorus}
`;
    const a = parseBarSheet(src);
    expect(a.sections[0].rows[0].notesBefore).toEqual(['let it breathe']);
    expect(a.sections[1].repeat).toBe(2);
    expect(a.sections[1].rows[0].tab).toEqual(['e|---3---|']);
    expect(isInstrumental(a.sections[1].rows[0])).toBe(true);
    const b = parseBarSheet(serializeBarSheet(a, '3/4'));
    expect(b.sections).toEqual(a.sections);
    expect(b.defines).toEqual(a.defines);
    expect(serializeBarSheet(b, '3/4')).toBe(serializeBarSheet(a, '3/4'));
  });
  it('splits words by weight', () => {
    expect(splitWords('one two three four', [1, 1])).toEqual(['one two ', 'three four']);
  });
});

/** The start beat of every row, and the total: what must not change when a song is converted. */
function legacyRowStarts(sheet: Sheet, meta: Parameters<typeof buildTimeline>[1]) {
  const tl = buildTimeline(sheet.sections, meta);
  return { starts: tl.map(t => t.startBeat), total: tl.length ? tl[tl.length - 1].startBeat + tl[tl.length - 1].beats : 0 };
}
function barRowStarts(src: string, meta: Parameters<typeof buildTimeline>[1]) {
  const tl = buildBarTimeline(withTabsPlayed(loadBarSheet(src, meta)), meta.timeSignature); // tabs played, as the old timing did
  return { starts: tl.groups.map(g => g.start), total: tl.total };
}

describe('migration from the line format keeps the timing', () => {
  const meta = { timeSignature: '4/4' as const, barOverrides: {}, restOverrides: {} };
  it('a chord per bar; text before the first chord becomes the pickup; chord beats preserved', () => {
    const old = parseChordPro('I [G]keep a song in my [Cadd9]coat\n[Em]warm till the [D]morning [C]light\n');
    const bars = legacyToBars(old, meta);
    const row = bars.sections[0].rows[0];
    expect(row.pickup?.text).toBe('I ');
    expect(row.bars.map(b => b.chords.map(c => c.name))).toEqual([['G'], ['Cadd9']]);
    expect(barRowStarts(serializeBarSheet(bars), meta)).toEqual(legacyRowStarts(old, meta));
  });
  it('per-line bar and rest overrides become held and rest bars', () => {
    const old = parseChordPro('[Am]one [G]two\n[C]three\n[F]four\n');
    const m = { ...meta, barOverrides: { 's0.l0': 4 }, restOverrides: { 's0.l1': 2 } };
    const bars = legacyToBars(old, m);
    expect(bars.sections[0].rows[0].bars.map(b => b.chords.map(c => c.name))).toEqual([['Am'], [], ['G'], []]);
    expect(bars.sections[0].rows[1].bars.length).toBe(3);
    expect(barRowStarts(serializeBarSheet(bars), meta)).toEqual(legacyRowStarts(old, m));
  });
  it('fixtures convert with identical row timing, and an "x2" intro repeats the sequence', () => {
    for (const f of ['ug-style.txt', 'ug-tabs-plain.txt', 'chordpro.cho']) {
      const sheet = importSheet(fixture(f));
      const m = { ...meta, timeSignature: (sheet.meta.timeSignature ?? '4/4') as '4/4' };
      expect(barRowStarts(serializeBarSheet(legacyToBars(sheet, m), m.timeSignature), m), f).toEqual(legacyRowStarts(sheet, m));
    }
    const intro = legacyToBars(parseChordPro('[G] [C] [Em] [D] x2\n'), meta).sections[0].rows[0];
    expect(intro.repeat).toBe(2);
    expect(intro.bars.map(b => b.chords[0].name)).toEqual(['G', 'C', 'Em', 'D']);
  });
});

describe('words that contain a bar-line character', () => {
  it('a | inside the words is written as ¦ and does not create bars', async () => {
    const { legacyToBars: toBars } = await import('../src/shared/bars');
    const sh = toBars(parseChordPro('[G]one\n| (x) made | | up |\n'), { timeSignature: '4/4', barOverrides: {} });
    const back = parseBarSheet(serializeBarSheet(sh));
    expect(back.sections[0].rows[1].bars.length).toBe(sh.sections[0].rows[1].bars.length);
  });
});

describe('repairs', () => {
  it('a section name stored as a chord ("[Chorus]") starts that section', () => {
    const sh = parseBarSheet('{x_bars: 1}\n{start_of_verse: Verse}\n| [G]made up |\n| [Chorus](made up words) |\n| [C]more |\n{end_of_verse}\n');
    expect(sh.sections.map(s => s.name)).toEqual(['Verse', 'Chorus']);
    expect(sh.sections[1].rows[0].bars[0]).toEqual({ lyric: '(made up words) ', chords: [] });
  });
});

describe('chord shape options', async () => {
  const { voicingOptions, voicingFor } = await import('../src/shared/voicings');
  const { parseBarSheet: parse, serializeBarSheet: ser } = await import('../src/shared/bars');
  const ctx = { tuning: 'E A D G B E', chordsAreShapes: true, defines: {} };
  it('G has several shapes; the first is the default', () => {
    const o = voicingOptions('G', ctx);
    expect(o.length).toBeGreaterThanOrEqual(3);
    expect(o[0]).toEqual(voicingFor('G', ctx));
    expect(new Set(o.map(x => x.frets.join())).size).toBe(o.length);
  });
  it('a chosen shape is saved as {define} and read back', () => {
    const o = voicingOptions('G', ctx);
    const sh = parse('{x_bars: 1}\n| [G]one |\n');
    const text = ser({ ...sh, defines: { G: o[2] } });
    expect(text).toMatch(/\{define: G base-fret \d+ frets/);
    expect(voicingFor('G', { ...ctx, defines: parse(text).defines })!.frets).toEqual(o[2].frets);
  });
  it('other tunings get options too', () => {
    expect(voicingOptions('D', { ...ctx, tuning: 'D A D F# B E' }).length).toBeGreaterThanOrEqual(2);
  });
});
