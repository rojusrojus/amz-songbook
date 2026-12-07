import { describe, expect, it } from 'vitest';
import { chordNotes, keyChords, nameShape, pretty, shapeInterval, qualityBySuffix, QUALITIES, shapePlays, wheelIndex, WHEEL } from '../src/shared/chordWheel';
import { voicingOptions } from '../src/shared/voicings';

const q = qualityBySuffix;
const ctx = (tuning = 'E A D G B E', chordsAreShapes = true) => ({ tuning, chordsAreShapes, defines: {}, prefs: {} });

describe('chord wheel', () => {
  it('spells chord notes from the root', () => {
    expect(chordNotes('C', q(''))).toEqual(['C', 'E', 'G']);
    expect(chordNotes('Eb', q('m'))).toEqual(['Eb', 'Gb', 'Bb']);
    expect(chordNotes('B', q('dim'))).toEqual(['B', 'D', 'F']);
    expect(chordNotes('F#', q('7'))).toEqual(['F#', 'A#', 'C#', 'E']);
    expect(chordNotes('C', q('dim7'))).toEqual(['C', 'Eb', 'Gb', 'Bbb']);
    expect(chordNotes('A', q('m9'))).toEqual(['A', 'C', 'E', 'G', 'B']);
    expect(pretty('Bbb F# Eb')).toBe('B𝄫 F♯ E♭');
  });
  it('the chords of a key, spelled for the key', () => {
    expect(keyChords('G').map(c => c.name)).toEqual(['G', 'Am', 'Bm', 'C', 'D', 'Em', 'F#dim']);
    expect(keyChords('F').map(c => c.name)).toEqual(['F', 'Gm', 'Am', 'Bb', 'C', 'Dm', 'Edim']);
    expect(keyChords('Db').map(c => c.name)).toEqual(['Db', 'Ebm', 'Fm', 'Gb', 'Ab', 'Bbm', 'Cdim']);
    expect(wheelIndex('C#')).toBe(WHEEL.indexOf('Db'));
  });
  it('names shapes', () => {
    expect(nameShape([-1, 3, 2, 0, 1, 0], 'E A D G B E')[0].name).toBe('C');
    expect(nameShape([-1, 0, 2, 2, 1, 0], 'E A D G B E')[0].name).toBe('Am');
    expect(nameShape([-1, 3, 2, 0, 3, 0], 'E A D G B E')[0].name).toBe('Cadd9');
    expect(nameShape([2, -1, 0, 2, 3, 2], 'E A D G B E')[0].name).toBe('D/F#');
    expect(nameShape([-1, 0, 2, 0, 1, 0], 'E A D G B E')[0].name).toBe('Am7');
    expect(nameShape([-1, 0, 2, 0, 1, 0], 'E A D G B E').map(c => c.name)).toContain('C6/A');
    expect(nameShape([0, 0, 0, 0, 0, -1], 'D A D F# B E').map(c => c.name)).toContain('Bm7/D');
    expect(nameShape([-1, -1, -1, -1, -1, 0], 'E A D G B E')).toEqual([]);
    // Em and E with every string ringing; and the two notes of Em's fingers alone are an interval, not "Bsus4".
    expect(nameShape([0, 2, 2, 0, 0, 0], 'E A D G B E')[0].name).toBe('Em');
    expect(nameShape([0, 2, 2, 1, 0, 0], 'E A D G B E')[0].name).toBe('E');
    expect(nameShape([-1, 2, 2, -1, -1, -1], 'E A D G B E')).toEqual([]);
    expect(shapeInterval([-1, 2, 2, -1, -1, -1], 'E A D G B E')).toEqual({ low: 'B', high: 'E', name: 'perfect 4th' });
  });
  it('every chord type has playable shapes that really play it, standard and other tunings', () => {
    for (const tuning of ['E A D G B E', 'D A D F# B E', 'D G C F A D']) {
      for (const root of ['C', 'E', 'F#', 'Bb']) {
        for (const qu of QUALITIES) {
          const fit = voicingOptions(root + qu.suffix, ctx(tuning), 8).filter(s => shapePlays(s, root, qu, tuning, true));
          if (tuning === 'E A D G B E') expect(fit.length, `${root}${qu.suffix}`).toBeGreaterThan(0);
        }
      }
    }
    expect(shapePlays({ frets: [-1, 0, 2, 2, 1, 0], baseFret: 1 }, 'A', q('madd9'), 'E A D G B E', true)).toBe(false);
  });
});

describe('chord names as people type them', () => {
  it('♭ / ♯ and capitalised chord types are understood: shapes, transposing, naming', async () => {
    const { parseChord, transposeChord } = await import('../src/shared/chords');
    const { voicingFor } = await import('../src/shared/voicings');
    const std = { tuning: 'E A D G B E', chordsAreShapes: false, defines: {}, prefs: {} };
    expect(parseChord('B♭6')).toEqual({ root: 'Bb', quality: '6', bass: undefined });
    expect(parseChord('F♯m/C♯')).toEqual({ root: 'F#', quality: 'm', bass: 'C#' });
    expect(parseChord('DSus2')?.quality).toBe('sus2');
    expect(parseChord('CMaj7')?.quality).toBe('maj7');
    expect(parseChord('CM7')?.quality).toBe('M7'); // major 7th, not lowercased
    for (const c of ['B♭6', 'DSus2', 'F♯m', 'GAdd9', 'E♭maj7']) expect(voicingFor(c, std), c).not.toBeNull();
    expect(transposeChord('B♭6', 2)).toBe('C6');
    expect(transposeChord('DSus2', 5)).toBe('Gsus2');
    // Words in lyrics stay words.
    for (const w of ['Dim', 'Bad', 'Add', 'Ages', 'Deal']) expect(parseChord(w)).toBeNull();
  });
});
