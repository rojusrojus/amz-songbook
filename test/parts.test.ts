import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newMeta } from '../src/shared/model';
import { parseBarSheet } from '../src/shared/bars';
import { keysVoicing, newKeysPart, soundingChord, bassMidi, bassNote, bassSpots, guitar2Chord, guitar2Shape, newBassPart, newGuitarPart, parseParts, serializeParts, unmatched } from '../src/shared/parts';
import { fromUG, toUG } from '../src/shared/ugText';

const SONG = `{time: 4/4}
{x_bars: 1}
{start_of_verse: Verse}
| [G]one two | [C]three four |
{end_of_verse}
{start_of_chorus: Chorus}
| [Em]la la | [D]la la |
{end_of_chorus}
`;

describe('other instruments: parts next to the song', () => {
  it('reads and writes a part; junk is dropped, not thrown', () => {
    const p = { guitar2: { ...newGuitarPart(), capo: 5, shapes: { D: 'xx0232', bad: 'zzz' }, sections: { Chorus: { tab: ['e|--3--|'], note: 'let ring' }, Empty: { tab: [''] } } } };
    const back = parseParts(serializeParts(p));
    expect(back.guitar2).toEqual({ capo: 5, tuning: 'E A D G B E', shapes: { D: 'xx0232' }, sections: { Chorus: { tab: ['e|--3--|'], note: 'let ring' } } });
    expect(parseParts('not json')).toEqual({});
    expect(parseParts('{"guitar2": {"capo": 40}}').guitar2?.capo).toBe(12);
  });

  it('a second guitar with its own capo plays the same sound with other shapes', () => {
    expect(guitar2Chord('G', 0, { ...newGuitarPart(), capo: 5 })).toBe('D');
    expect(guitar2Chord('G', 2, { ...newGuitarPart(), capo: 0 })).toBe('A');
    expect(guitar2Chord('Em', 3, { ...newGuitarPart(), capo: 3 })).toBe('Em');
    const part = { ...newGuitarPart(), shapes: { D: 'x.5.4.2.3.2' } };
    expect(guitar2Shape('D', part)?.frets).toEqual([-1, 5, 4, 2, 3, 2]);
  });

  it('parts for renamed or removed sections are listed', () => {
    const sheet = parseBarSheet(SONG);
    expect(unmatched({ ...newGuitarPart(), sections: { Chorus: { note: 'x' }, Bridge: { note: 'y' } } }, sheet)).toEqual(['Bridge']);
  });

  it('the Ultimate Guitar text never sees the parts: the same text with or without them, and an edit keeps them', () => {
    const sheet = parseBarSheet(SONG);
    const parts = serializeParts({ guitar2: { ...newGuitarPart(), capo: 5, sections: { Chorus: { tab: ['e|--3--|'] } } } });
    const before = toUG(sheet, '4/4');
    expect(toUG(parseBarSheet(SONG), '4/4')).toBe(before);
    expect(before).not.toContain('e|--3--|');
    const edited = fromUG(before.replace('one two', 'one more'), sheet, '4/4');
    expect(toUG(edited.sheet, '4/4')).toContain('one more');
    expect(parseParts(parts).guitar2?.sections.Chorus.tab).toEqual(['e|--3--|']);
  });

  it('stored as songs/<slug>.parts.json: not a song in the list, the .cho untouched, removed with the song', async () => {
    const { Store } = await import('../src/main/storage');
    const st = new Store(mkdtempSync(join(tmpdir(), 'amz-parts-')));
    const m = st.saveSong({ ...newMeta({ title: 'Paper' }), slug: 'paper' }, SONG, true);
    st.saveParts(m.slug, { guitar2: { ...newGuitarPart(), capo: 5 } });
    const songs = join(st.dir, 'songs');
    expect(existsSync(join(songs, 'paper.parts.json'))).toBe(true);
    expect(readFileSync(join(songs, 'paper.cho'), 'utf8')).toBe(SONG);
    expect(st.listSongs().map(x => x.meta.slug)).toEqual(['paper']);
    expect(st.getSong('paper').parts.guitar2?.capo).toBe(5);
    st.saveParts('paper', {});
    expect(existsSync(join(songs, 'paper.parts.json'))).toBe(false);
    st.saveParts('paper', { guitar2: newGuitarPart() });
    st.deleteSong('paper');
    expect(existsSync(join(songs, 'paper.parts.json'))).toBe(false);
  });

  it('bass: the root or the slash note, as it sounds (main capo added)', () => {
    expect(bassNote('G', 0)).toBe('G');
    expect(bassNote('G/B', 0)).toBe('B');
    expect(bassNote('Em7', 2)).toBe('F#');
    expect(bassNote('Cadd9', 5)).toBe('F');
    expect(bassNote('N.C.', 0)).toBeNull();
  });

  it('bass: where the note is on the neck, the lowest-sounding spot marked', () => {
    const g = bassSpots('G', 'E A D G');
    expect(g.find(x => x.main)).toEqual({ string: 0, fret: 3, main: true });
    expect(g).toContainEqual({ string: 2, fret: 5, main: false });
    expect(bassSpots('B', 'E A D G').find(x => x.main)).toEqual({ string: 1, fret: 2, main: true }); // B1: A string 2 (same as E string 7)
    expect(bassSpots('B', 'B E A D G').find(x => x.main)).toEqual({ string: 0, fret: 0, main: true }); // 5-string: open B
    expect(bassSpots('D', 'D A D G').find(x => x.main)).toEqual({ string: 0, fret: 0, main: true }); // drop D
    expect(bassMidi('E A D G B E')).toBeNull();
  });

  it('bass part: read and written; a bad tuning falls back to standard', () => {
    const p = parseParts(serializeParts({ bass: { ...newBassPart(), tuning: 'B E A D G', sections: { Verse: { note: 'eighths on the root' } } } }));
    expect(p.bass).toEqual({ tuning: 'B E A D G', sections: { Verse: { note: 'eighths on the root' } } });
    expect(parseParts('{"bass": {"tuning": "nonsense"}}').bass?.tuning).toBe('E A D G');
  });

  it('keys: the chord as it sounds, bass note in the left hand, the chord close around middle C', () => {
    expect(soundingChord('G', 2)).toBe('A');
    expect(soundingChord('Cadd9', 0)).toBe('Cadd9');
    const c = keysVoicing('C')!;
    expect(c.left).toBe(48); // C3
    expect(c.right.map(n => n % 12).sort()).toEqual([0, 4, 7]);
    expect(Math.max(...c.right) - Math.min(...c.right)).toBeLessThanOrEqual(12);
    expect(c.right.every(n => n >= 57 && n <= 76)).toBe(true);
    expect(keysVoicing('G/B')!.left).toBe(59); // B3
    const g7 = keysVoicing('G7')!;
    expect(g7.right.map(n => n % 12).sort((a, b) => a - b)).toEqual([2, 5, 7, 11]);
    for (const ch of ['C', 'Am', 'F#m7', 'Bbmaj7', 'Dsus4', 'Eadd9']) {
      const v = keysVoicing(ch)!;
      expect(v.right.every((n, i) => i === 0 || n > v.right[i - 1])).toBe(true);
      expect(Math.min(...v.right)).toBeGreaterThanOrEqual(57);
      expect(Math.max(...v.right)).toBeLessThanOrEqual(76);
    }
    expect(keysVoicing('N.C.')).toBeNull();
    expect(parseParts(serializeParts({ keys: { ...newKeysPart(), sections: { Verse: { note: 'pad, soft' } } } })).keys).toEqual({ sections: { Verse: { note: 'pad, soft' } } });
  });
});
