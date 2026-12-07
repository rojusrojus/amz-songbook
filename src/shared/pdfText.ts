// Chord sheets from PDF files (text PDFs, not scans): the text pieces a PDF reader gives, with where they sit on the
// page, turned back into plain text with chords above the right letters, ready for the normal import (importer.ts).
import { isChordLine } from './importer';

/** One piece of text on a page: x from the left, y from the bottom (PDF units), w its width, h its font size. */
export interface PdfPiece { str: string; x: number; y: number; w: number; h: number }

interface Line { y: number; h: number; pieces: PdfPiece[] }

/** Pieces on (nearly) the same baseline form a line, top to bottom, left to right. */
function linesOf(pieces: PdfPiece[]): Line[] {
  const sorted = pieces.filter(p => p.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const p of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - p.y) <= Math.max(1.5, Math.min(last.h, p.h) * 0.4)) { last.pieces.push(p); last.h = Math.max(last.h, p.h); }
    else lines.push({ y: p.y, h: p.h, pieces: [p] });
  }
  for (const l of lines) l.pieces.sort((a, b) => a.x - b.x);
  return lines;
}

/** Where each letter of a line sits (left edge, x), spreading each piece's width over its letters. */
function letterXs(line: Line, cw: number): { text: string; xs: number[] } {
  let text = ''; const xs: number[] = [];
  for (const p of line.pieces) {
    const per = p.str.length ? p.w / p.str.length : cw;
    if (text) {
      const end = xs[xs.length - 1] + (per || cw);
      if (p.x - end > cw * 0.3 && !text.endsWith(' ')) { text += ' '; xs.push(end); }
    }
    for (let i = 0; i < p.str.length; i++) { text += p.str[i]; xs.push(p.x + per * i); }
  }
  return { text, xs };
}

/** A line as monospace text: each piece at its column (x over the usual letter width). */
function columns(line: Line, left: number, cw: number): string {
  let out = '';
  for (const p of line.pieces) {
    const col = Math.max(0, Math.round((p.x - left) / cw));
    if (col > out.length) out += ' '.repeat(col - out.length);
    else if (out && !out.endsWith(' ')) out += ' ';
    out += p.str;
  }
  return out.replace(/\s+$/, '');
}

/** A chord line placed over the lyric line under it: each chord at the letter it stands above. */
function chordsOver(chords: Line, lyric: { text: string; xs: number[] }): string {
  let out = '';
  for (const p of chords.pieces) {
    // A piece may hold several chords ("G   D/F#   Em"): place each by its own x.
    const per = p.str.length ? p.w / p.str.length : 0;
    for (const m of p.str.matchAll(/\S+/g)) {
      const x = p.x + per * (m.index ?? 0);
      let col = lyric.xs.findIndex(lx => lx >= x - per * 0.5);
      if (col < 0) col = lyric.text.length + Math.max(0, Math.round((x - (lyric.xs[lyric.xs.length - 1] ?? x)) / (per || 1)));
      if (col < out.length + (out ? 1 : 0)) col = out.length + (out ? 1 : 0);
      out += ' '.repeat(col - out.length) + m[0];
    }
  }
  return out;
}

/** The pages of a PDF (each a list of pieces) as chord-sheet text. */
export function pdfPagesToText(pages: PdfPiece[][]): string {
  const all = pages.flat().filter(p => p.str.trim());
  if (!all.length) return '';
  const widths = all.filter(p => p.str.trim().length >= 2).map(p => p.w / p.str.length).sort((a, b) => a - b);
  const cw = widths.length ? widths[Math.floor(widths.length / 2)] : (all[0].h || 10) * 0.5;
  const left = Math.min(...all.map(p => p.x));
  const out: string[] = [];
  for (const page of pages) {
    const lines = linesOf(page);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]; const prev = lines[i - 1];
      if (prev && prev.y - l.y > Math.max(prev.h, l.h) * 2.1 && out.length && out[out.length - 1] !== '') out.push(''); // a gap: a new part
      const plain = columns(l, left, cw);
      const next = lines[i + 1];
      if (isChordLine(plain) && next && l.y - next.y < l.h * 2.2 && !isChordLine(columns(next, left, cw))) {
        // The lyric keeps its indent on the page (in columns); each chord goes over the letter under it.
        const own = letterXs(next, cw);
        const indent = Math.max(0, Math.round((next.pieces[0].x - left) / cw));
        const lyric = { text: ' '.repeat(indent) + own.text, xs: [...Array<number>(indent).fill(-Infinity), ...own.xs] };
        out.push(chordsOver(l, lyric).replace(/\s+$/, ''));
        out.push(lyric.text.replace(/\s+$/, ''));
        i++;
        continue;
      }
      out.push(plain);
    }
    if (out.length && out[out.length - 1] !== '') out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
