import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { importSheet, isChordLine, isTabLine, normaliseTuning } from '../src/shared/importer';
import { parseChordPro, serializeChordPro } from '../src/shared/chordpro';
import { displayChord, simplifyChord, transposeChord } from '../src/shared/chords';
import type { Line } from '../src/shared/model';

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const lyric = (l: Line) => { if (l.kind !== 'lyric') throw new Error(`expected lyric, got ${l.kind}`); return l.segments; };

describe('Ultimate Guitar style paste', () => {
  const sheet = importSheet(fixture('ug-style.txt'));

  it('picks up title, artist, capo, tuning and key', () => {
    expect(sheet.meta).toMatchObject({ title: 'Paper Lanterns', artist: 'The Test Band', capo: 5, tuning: 'D A D F# B E', key: 'Am' });
  });

  it('detects sections', () => {
    expect(sheet.sections.map(s => [s.name, s.type])).toEqual([['Intro', 'intro'], ['Verse 1', 'verse'], ['Tab', 'part'], ['Chorus', 'chorus']]);
  });

  it('puts chords on the syllable under them', () => {
    const [l1, l2] = sheet.sections[1].lines.map(lyric);
    expect(l1).toEqual([{ chord: 'Am', text: 'Paper lanterns ' }, { chord: 'G', text: 'over water' }]);
    expect(l2[0]).toEqual({ chord: 'C', text: 'drifting where the ' });
    expect(l2[1]).toEqual({ chord: 'F', text: 'river bends' });
  });

  it('snaps a chord that is one character into a word, but keeps real mid-word chords', () => {
    expect(importSheet('Am   G\nwalk aaway').sections[0].lines[0]).toMatchObject({ segments: [{ chord: 'Am', text: 'walk ' }, { chord: 'G', text: 'aaway' }] });
    expect(importSheet('C      F\nhello there').sections[0].lines[0]).toMatchObject({ segments: [{ chord: 'C', text: 'hello ' }, { chord: 'F', text: 'there' }] });
    expect(importSheet('C       F\nunderstanding').sections[0].lines[0]).toMatchObject({ segments: [{ chord: 'C', text: 'understa' }, { chord: 'F', text: 'nding' }] });
  });

  it('keeps chord-only lines with their repeat mark', () => {
    const segs = lyric(sheet.sections[0].lines[0]);
    expect(segs.map(s => s.chord)).toEqual(['Am', 'G', 'C', 'F']);
    expect(segs[3].text).toContain('x2');
  });

  it('keeps tab blocks as monospace rows', () => {
    const tab = sheet.sections[2].lines[0];
    expect(tab.kind).toBe('tab');
    if (tab.kind === 'tab') expect(tab.rows).toHaveLength(3);
  });

  it('strips [ch] tags and handles N.C.', () => {
    const [hold, nc] = sheet.sections[3].lines.map(lyric);
    expect(hold.map(s => s.chord)).toEqual(['C', 'G']);
    expect(hold[0].text).toBe('Hold the ');
    expect(nc[0].chord).toBe('N.C.');
    expect(nc[0].text).toBe('nothing left to say');
  });

  it('round-trips through ChordPro', () => {
    const again = parseChordPro(serializeChordPro(sheet));
    expect(again.sections.map(s => s.lines.length)).toEqual(sheet.sections.map(s => s.lines.length));
    expect(lyric(again.sections[1].lines[0])).toEqual(lyric(sheet.sections[1].lines[0]));
    expect(again.meta.capo).toBe(5);
  });
});

describe('plain headers and slash chords', () => {
  const sheet = importSheet(fixture('ug-tabs-plain.txt'));
  it('reads "Verse:" headers and slash/sus/maj7 chords', () => {
    expect(sheet.sections.map(s => s.name)).toEqual(['Verse', 'Chorus']);
    const v = lyric(sheet.sections[0].lines[0]);
    expect(v.map(s => s.chord)).toEqual([undefined, 'D', 'A/C#', 'Bm']);
    expect(v[1].text.startsWith('road')).toBe(true);
    expect(lyric(sheet.sections[1].lines[0]).map(s => s.chord)).toEqual([undefined, 'Gmaj7', 'Asus4', 'A']);
  });
});

describe('ChordPro input', () => {
  const sheet = importSheet(fixture('chordpro.cho'));
  it('reads directives, sections, {bars}, {define} and tabs', () => {
    expect(sheet.meta).toMatchObject({ title: 'Kitchen Window', artist: 'Demo Writer', capo: 2, bpm: 70, timeSignature: '3/4' });
    expect(sheet.sections.map(s => s.type)).toEqual(['verse', 'chorus', 'part']);
    expect(sheet.sections[0].lines[1]).toMatchObject({ kind: 'lyric', bars: 4 });
    expect(sheet.defines.F9).toEqual({ frets: [1, -1, 3, 2, 1, 3], baseFret: 1 });
    expect(sheet.sections[2].lines[0].kind).toBe('tab');
    expect(lyric(sheet.sections[1].lines[0])).toEqual([{ chord: 'C', text: 'Stay a ' }, { chord: 'G', text: 'little ' }, { chord: 'D', text: 'while' }]);
  });
  it('writes {define} back with relative frets', () => {
    expect(serializeChordPro(sheet)).toContain('{define: F9 base-fret 1 frets 1 x 3 2 1 3}');
  });
});

describe('line detection', () => {
  it('tells chord lines from lyric lines', () => {
    expect(isChordLine('Am   G   C/G   F#m7b5')).toBe(true);
    expect(isChordLine('Am I the only one')).toBe(false);
    expect(isChordLine('A man walks by')).toBe(false);
    expect(isChordLine('| Em | C | x2')).toBe(true);
  });
  it('spots tab lines', () => {
    expect(isTabLine('e|---0---2---|')).toBe(true);
    expect(isTabLine('Every day I wake')).toBe(false);
  });
  it('normalises tunings', () => {
    expect(normaliseTuning('DADF#BE')).toBe('D A D F# B E');
    expect(normaliseTuning('Standard (E A D G B E)')).toBe('E A D G B E');
    expect(normaliseTuning('D G C F A D (whole step down)')).toBe('D G C F A D');
  });
});

describe('transpose and simplify', () => {
  it('transposes up and down, keeping slash bass', () => {
    expect(transposeChord('Am', 2)).toBe('Bm');
    expect(transposeChord('G', -2)).toBe('F');
    expect(transposeChord('D/F#', 1)).toBe('Eb/G');
    expect(transposeChord('Bb', 1)).toBe('B');
    expect(transposeChord('E', 1)).toBe('F');
    expect(transposeChord('C', 1)).toBe('C#');
  });
  it('simplifies', () => {
    expect(simplifyChord('Fm9')).toBe('Fm');
    expect(simplifyChord('Cmaj7')).toBe('C');
    expect(simplifyChord('G7sus4')).toBe('Gsus4');
    expect(simplifyChord('Bm7b5')).toBe('Bdim');
    expect(simplifyChord('D/F#')).toBe('D');
    expect(displayChord('Fm9', 2, true)).toBe('Gm');
  });
});

describe('link import helpers', async () => {
  const { parseSearch, extractSheet, decodeEntities } = await import('../src/main/linkImport');
  const store = (data: unknown) => `<div class="js-store" data-content="${JSON.stringify(data).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div>`;
  it('parses search results, chords first, and decodes names', () => {
    const html = store({ store: { page: { data: { results: [
      { type: 'Tabs', song_name: 'Made Up', artist_name: 'Jos&eacute; Test', version: 1, rating: 4.5, votes: 90, tab_url: 'https://tabs.ultimate-guitar.com/tab/1' },
      { type: 'Chords', song_name: 'Made Up', artist_name: 'Jos&eacute; Test', version: 2, rating: 4.14, votes: 7, tab_url: 'https://tabs.ultimate-guitar.com/tab/2' },
      { type: 'Pro', song_name: 'x', tab_url: 'https://www.ultimate-guitar.com/pro/' },
    ] } } } });
    const r = parseSearch(html);
    expect(r.map(x => x.url)).toEqual(['https://tabs.ultimate-guitar.com/tab/2', 'https://tabs.ultimate-guitar.com/tab/1']);
    expect(r[0]).toMatchObject({ artist: 'José Test', rating: 4.1, votes: 7 });
  });
  it('extracts the sheet text from a page', () => {
    const html = store({ store: { page: { data: { tab_view: { wiki_tab: { content: '[Verse]\r\n[ch]Am[/ch]\r\nmade up words' } } } } } });
    expect(extractSheet(html)).toContain('[ch]Am[/ch]');
    expect(decodeEntities('Gonz&aacute;lez &amp; Co')).toBe('González & Co');
  });
});

describe('notes before the song and instructions', () => {
  const ug = `This is how I play it live, slower than the record.
Strumming: D DU UDU
Hope you enjoy!

[Intro]
Am   G

[Verse 1]
Am          G
made up words go here
just a line with no chord change
(let ring)
Repeat chorus x2`;
  const sheet = importSheet(ug);
  it('text before the first chord or section becomes notes', () => {
    expect(sheet.sections[0].name).toBe('');
    expect(sheet.sections[0].lines.map(l => l.kind)).toEqual(['comment', 'comment', 'comment']);
    expect(sheet.sections[0].lines[1]).toMatchObject({ kind: 'comment', text: 'Strumming: D DU UDU' });
  });
  it('instructions inside the song become notes; plain lyric lines stay timed', () => {
    expect(sheet.sections[2].lines.map(l => l.kind)).toEqual(['lyric', 'lyric', 'comment', 'comment']);
  });
  it('the timeline starts at the first chord line', async () => {
    const { buildTimeline } = await import('../src/shared/timing');
    const tl = buildTimeline(sheet.sections, { timeSignature: '4/4', barOverrides: {} });
    expect(tl[0].startBeat).toBe(0);
    expect(tl[0].line.kind === 'lyric' && tl[0].line.segments[0].chord).toBe('Am');
  });
  it('already-saved ChordPro with a text prelude is read the same way, and saves back as {comment}', () => {
    const cho = parseChordPro('Please read: tuned down a half step\n[Am]made up [G]words\n');
    expect(cho.sections[0].lines.map(l => l.kind)).toEqual(['comment', 'lyric']);
    expect(serializeChordPro(cho)).toContain('{comment: Please read: tuned down a half step}');
  });
  it('a lyrics-only sheet keeps its lines as lyrics', () => {
    expect(importSheet('first made up line\nsecond made up line').sections[0].lines.map(l => l.kind)).toEqual(['lyric', 'lyric']);
  });
});

describe('chord charts and bracketed lines', () => {
  it('chord chart lines become custom shapes, not lyrics or notes', () => {
    const s = importSheet('G      320003\nCm     x35543\nF9  1 x 3 2 1 3\n\n[Verse]\nG        Cm\nmade up words here\n');
    expect(Object.keys(s.defines)).toEqual(['G', 'Cm', 'F9']);
    expect(s.defines.Cm).toEqual({ frets: [-1, 3, 5, 5, 4, 3], baseFret: 1 });
    expect(s.sections.flatMap(x => x.lines).map(l => l.kind)).toEqual(['lyric']);
  });
  it('bracketed directions are notes; bracketed sung lines stay lyrics', () => {
    const s = importSheet('[Verse]\nAm      G\nmade up words\n(let ring)\n(made up backing words here)\n*repeat x2*');
    expect(s.sections[0].lines.map(l => l.kind)).toEqual(['lyric', 'comment', 'lyric', 'comment']);
  });
});

describe('link import only reaches public pages', async () => {
  const { isPublicHost, fetchSheet } = await import('../src/main/linkImport');
  it('refuses the Mac, the router and the home network', async () => {
    for (const h of ['localhost', '127.0.0.1', '10.0.0.1', '192.168.1.20', '172.20.0.5', '169.254.1.1', 'my-mac.local', 'router', '[::1]', 'fd00::1'])
      expect(isPublicHost(h), h).toBe(false);
    for (const h of ['tabs.ultimate-guitar.com', 'www.google.com', '8.8.8.8']) expect(isPublicHost(h), h).toBe(true);
    await expect(fetchSheet('http://10.0.0.1/admin')).rejects.toThrow(/public/);
  });
});
