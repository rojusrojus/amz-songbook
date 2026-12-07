import { describe, expect, it } from 'vitest';
import { importSheet } from '../src/shared/importer';
import { pdfPagesToText, type PdfPiece } from '../src/shared/pdfText';

// A made-up sheet as a PDF reader gives it: pieces with positions. Proportional font: letters 5 or 9 wide.
const piece = (str: string, x: number, y: number, per = 6, h = 12): PdfPiece => ({ str, x, y, w: str.length * per, h });

describe('PDF chord sheets', () => {
  it('puts each chord over the letter it stands above, even in a proportional font', () => {
    // "walking down the river" with letters 6 wide from x=50: "d" of down at 50+8*6=98, "r" of river at 50+17*6=152
    const text = pdfPagesToText([[
      piece('[Verse 1]', 50, 700),
      piece('G', 50, 680), piece('Em', 98, 680), piece('C', 152, 680),
      piece('walking down the river', 50, 666),
    ]]);
    const lines = text.split('\n');
    expect(lines[1]).toBe('G       Em       C');
    expect(lines[2]).toBe('walking down the river');
    const sheet = importSheet(text);
    const segs = sheet.sections[0].lines[0];
    expect(segs.kind).toBe('lyric');
    if (segs.kind === 'lyric') expect(segs.segments.map(s => [s.chord ?? '', s.text])).toEqual([['G', 'walking '], ['Em', 'down the '], ['C', 'river']]);
  });
  it('chords in one piece ("G   D") are placed by their own x', () => {
    const text = pdfPagesToText([[{ str: 'G       D', x: 50, y: 680, w: 9 * 6, h: 12 }, piece('one more time', 50, 666)]]);
    expect(text.split('\n')[0]).toBe('G       D');
  });
  it('a wide gap starts a new part; pages follow each other', () => {
    const text = pdfPagesToText([[piece('line one', 50, 700), piece('line two', 50, 686), piece('after a gap', 50, 640)], [piece('page two', 50, 700)]]);
    expect(text).toBe('line one\nline two\n\nafter a gap\n\npage two\n');
  });
  it('words of one line given as separate pieces keep their spaces', () => {
    const text = pdfPagesToText([[piece('hello', 50, 700), piece('there', 50 + 6 * 6, 700)]]);
    expect(text).toBe('hello there\n');
  });
  it('an empty PDF gives nothing', () => {
    expect(pdfPagesToText([[], [{ str: '  ', x: 0, y: 0, w: 5, h: 12 }]])).toBe('');
  });
});
