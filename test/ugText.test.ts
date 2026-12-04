import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBarSheet, serializeBarSheet } from '../src/shared/bars';
import { fromUG, toUG } from '../src/shared/ugText';

const song = parseBarSheet(`{time: 4/4}
{x_bars: 1}
{start_of_intro: Intro}
| [G] | [Cadd9] | [Em] | [D] | x2
{end_of_intro}
{start_of_verse: Verse 1}
{comment: let it ring}
and | [G]made up words | - | [C]over the | [D@3]line |
| [Em]second made up line | [C]here |
{end_of_verse}
{start_of_chorus: Chorus}
{repeat: 2}
| [C]sing a made [G]up chorus | - |
{end_of_chorus}
`);

describe('chords over lyrics (Ultimate Guitar style)', () => {
  const ug = toUG(song, '4/4', { capo: 2, tuning: 'D A D F# B E' });
  it('writes headers, Capo/Tuning, chords over their syllables, bar lines for instrumentals, repeats', () => {
    expect(ug).toContain('Capo: 2nd fret\nTuning: D A D F# B E');
    expect(ug).toContain('[Intro]\n| G    | Cadd9 | Em   | D    |  x2');
    expect(ug).toContain('[Chorus x2]');
    expect(ug).toContain('Note: let it ring');
    const lines = ug.split('\n');
    const i = lines.indexOf('and made up words over the line');
    expect(i).toBeGreaterThan(0);
    const chordLine = lines[i - 1];
    expect(chordLine.indexOf('G')).toBe('and '.length);
    expect(chordLine.indexOf('C')).toBe('and made up words '.length);
  });
  it('reads its own text back to the same song', () => {
    const back = fromUG(ug, song, '4/4');
    expect(serializeBarSheet(back.sheet)).toBe(serializeBarSheet(song));
    expect(back.meta).toMatchObject({ capo: 2, tuning: 'D A D F# B E' });
  });
  it('changing words keeps the bars, rests and chord beats', () => {
    const edited = toUG(song, '4/4').replace('and made up words over the line', 'so new words go over that line');
    const row = fromUG(edited, song, '4/4').sheet.sections[1].rows[0];
    expect(row.bars.length).toBe(4);
    expect(row.bars[1].lyric).toBe(''); // the rest bar is still a rest
    expect(row.bars[3].chords[0]).toMatchObject({ name: 'D', beat: 2 }); // still on beat 3
    expect((row.pickup?.text ?? '') + row.bars.map(b => b.lyric).join('')).toContain('so new words go over that line');
  });
  it('changing a chord re-reads only that row; an inserted line does not disturb the rest', () => {
    const edited = toUG(song, '4/4')
      .replace('[Chorus x2]', 'C\nan extra made up line\n\n[Chorus x2]')
      .replace(/Em(\s+)C\nsecond made up line here/, 'Am$1C\nsecond made up line here');
    const out = fromUG(edited, song, '4/4').sheet;
    const verse = out.sections[1].rows;
    expect(verse[0].bars.length).toBe(4); // untouched row keeps its rhythm
    expect(verse[1].bars[0].chords[0].name).toBe('Am'); // changed row read fresh
    expect(out.sections[2].rows[0].bars.length).toBe(2); // the chorus after the inserted line keeps its rest bar
    expect(out.sections[2].repeat).toBe(2);
  });
  it('a ChordPro fixture survives the round trip (bars, chords, beats, tabs, custom shapes)', () => {
    const demo = parseBarSheet(readFileSync(new URL('./fixtures/chordpro.cho', import.meta.url), 'utf8').replace('{time: 3/4}', '{time: 3/4}\n{x_bars: 1}'), '3/4');
    // Title, artist and tempo live in the song's details, not in this text; a tab after a section joins that section.
    const rows = (sh: typeof demo) => sh.sections.flatMap(x => x.rows).map(r => ({ bars: r.bars, pickup: r.pickup, repeat: r.repeat, tab: r.tab }));
    const back = fromUG(toUG(demo, '3/4'), demo, '3/4').sheet;
    expect(rows(back)).toEqual(rows(demo));
    expect(back.defines).toEqual(demo.defines);
  });
});

describe('rest bars in chords-over-lyrics text', async () => {
  const { importSheet } = await import('../src/shared/importer');
  const { legacyToBars } = await import('../src/shared/bars');
  it('"| % | - |" is two rest bars, not words', () => {
    const sh = legacyToBars(importSheet('[Verse]\nG\nmade up words\n| % | - |\n'), { timeSignature: '4/4', barOverrides: {} });
    const r = sh.sections[0].rows[1];
    expect(r.bars).toEqual([{ lyric: '', chords: [] }, { lyric: '', chords: [] }]);
  });
});

describe('export for Ultimate Guitar submission', async () => {
  const { parseBarSheet } = await import('../src/shared/bars');
  const { toUG: ug, ugWarnings } = await import('../src/shared/ugText');
  const sh = parseBarSheet(`{x_bars: 1}
{start_of_verse: Verse}
{comment: let it ring}
| [G]made up | [C]words |
{end_of_verse}
{start_of_chorus: Chorus}
{repeat: 2}
| [D]sing it | [G]loud | x2
| [Em] | [C] | x2
{end_of_chorus}
{start_of_verse: Verse}
| [G]second | [C]verse |
{end_of_verse}
`);
  const text = ug(sh, '4/4', { forPosting: true, forSubmission: true });
  it('repeats are written out, repeated parts numbered, notes in brackets', () => {
    expect(text).not.toMatch(/\[Chorus x2\]/);
    expect(text.match(/^\[Chorus (\d)\]$/gm)).toEqual(['[Chorus 1]', '[Chorus 2]']);
    expect(text.match(/^\[Verse (\d)\]$/gm)).toEqual(['[Verse 1]', '[Verse 2]']);
    expect(text.match(/^sing it loud$/gm)?.length).toBe(4); // 2 rows × 2 passes
    expect(text).toContain('(let it ring)');
    expect(text).toMatch(/\| Em\s+\| C\s+\|\s+x2/); // a chord-only line may keep x2
  });
  it('the check flags long stretches without chords and odd chord names', () => {
    expect(ugWarnings(text)).toEqual([]);
    expect(ugWarnings('[Verse]\nG\na\nb\nc\nd\ne\n').join()).toMatch(/every 4th line/);
    expect(ugWarnings('[Verse]\nGzz9 C\nwords\n').join()).toMatch(/Gzz9/);
  });
});
describe('UG check ignores tab and count lines', async () => {
  const { ugWarnings } = await import('../src/shared/ugText');
  it('no false alarm for a tab block; a source credit is flagged', () => {
    expect(ugWarnings('[Intro]\n| G | C |\ne|---3---|\nB|---0---|\nG|---0---|\nD|---0---|\nA|-2-----|\nE|-3-----|\n1 & 2 & 3 & 4 &\n')).toEqual([]);
    expect(ugWarnings('[Intro]\n(tabbed by someone)\nG\nwords\n').join()).toMatch(/another source/);
  });
});
