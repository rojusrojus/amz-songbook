// Paste import: turn a chord sheet copied from a website into a Sheet (saved as ChordPro).
// Handles Ultimate Guitar style (chord line above lyric line), [ch] tags, section headers,
// Capo/Tuning lines, tab blocks, chord-only lines, x2 repeats, N.C., and ChordPro input.
import { isChord, isNoChord, noteToPc } from './chords';
import { assignIds, markNotes, parseChordPro, SECTION_RE, sectionType } from './chordpro';
import type { Line, Section, Segment, Sheet, SheetMeta } from './model';

const REPEAT = /^\(?\s*(x\s*\d{1,2}|\d{1,2}\s*x)\s*\)?$/i;
const FILLER = /^(\||\|\||-+|\/|%|\*|\.{2,}|:\||\|:)$/;

function chordToken(t: string): string | null {
  const s = t.replace(/^\(|\)$/g, '');
  if (isChord(s)) return s;
  if (isNoChord(s)) return 'N.C.';
  return null;
}

/** Tokens with their starting columns. */
function tokens(line: string) {
  const out: { text: string; col: number }[] = [];
  const re = /\S+/g; let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push({ text: m[0], col: m.index });
  return out;
}

export function isChordLine(line: string): boolean {
  const ts = tokens(line);
  if (!ts.length) return false;
  let chords = 0;
  for (const t of ts) {
    if (chordToken(t.text)) chords++;
    else if (!REPEAT.test(t.text) && !FILLER.test(t.text)) return false;
  }
  // A line of bar lines with only rests ("| % | - |") counts too: those are rest bars.
  return chords > 0 || (/\|/.test(line) && ts.some(t => t.text === '%' || /^-+$/.test(t.text)));
}

export function isTabLine(line: string): boolean {
  return /^\s*[A-Ga-g][#b]?\s*[|:]/.test(line) && /-{3,}|[|:][\d-]/.test(line) && /^[\sA-Ga-g#b|:0-9\-hpbrsxX/\\~()<>.^*=]+$/.test(line);
}

function headerName(line: string): string | null {
  const t = line.trim();
  const br = /^\[([^\]]+)\]\s*:?$/.exec(t);
  if (br) return isChord(br[1].trim()) ? null : br[1].trim();
  if (t.length <= 30 && SECTION_RE.test(t) && /^[\w\s\-'’#().0-9]+:?$/.test(t)) {
    const words = t.replace(/:$/, '').split(/\s+/);
    if (words.length <= 4 && (t.endsWith(':') || words.length <= 3)) return t.replace(/:$/, '').trim();
  }
  return null;
}

const ORDINAL = /(\d+)(?:st|nd|rd|th)?/i;

/** Lines such as "Capo: 5th fret", "Tuning: D A D F# B E", "Key: Am", "BPM: 70" fill in the metadata. */
function metaLine(line: string, meta: SheetMeta): boolean {
  const t = line.trim();
  let m: RegExpExecArray | null;
  if ((m = /^capo\s*[:\-]?\s*(.*)$/i.exec(t))) {
    const v = m[1].trim();
    if (/^(no capo|none|no|-|0)$/i.test(v)) { meta.capo = 0; return true; }
    const n = ORDINAL.exec(v); if (n) { meta.capo = Number(n[1]); return true; }
    if (/^capo$/i.test(t)) return false;
  }
  if (/^no capo$/i.test(t)) { meta.capo = 0; return true; }
  if ((m = /^tuning\s*[:\-]\s*(.+)$/i.exec(t))) { meta.tuning = normaliseTuning(m[1]); return true; }
  if ((m = /^key\s*[:\-]\s*([A-G][#b]?m?)\b/i.exec(t))) { meta.key = m[1]; return true; }
  if ((m = /^(?:bpm|tempo)\s*[:\-]\s*(\d{2,3})/i.exec(t))) { meta.bpm = Number(m[1]); return true; }
  if ((m = /^time(?: signature)?\s*[:\-]\s*(4\/4|3\/4|6\/8)/i.exec(t))) { meta.timeSignature = m[1] as SheetMeta['timeSignature']; return true; }
  if (/^(difficulty|author|chords by|tabbed by|transcribed by|level)\b\s*:?/i.test(t)) return true;
  return false;
}

/** "Standard", "Eb Ab Db Gb Bb Eb", "DADF#BE", "D A D F# B E (half step down)" → "D A D F# B E". */
export function normaliseTuning(v: string): string {
  const s = v.replace(/\(.*?\)/g, '').trim();
  if (/^(e\s*)?standard/i.test(s)) return 'E A D G B E';
  if (/half\s*step\s*down/i.test(v) && !/[A-G]/.test(s.replace(/half.*$/i, ''))) return 'Eb Ab Db Gb Bb Eb';
  if (/(whole|full)\s*step\s*down/i.test(v) && !/[A-G]/.test(s.replace(/(whole|full).*$/i, ''))) return 'D G C F A D';
  const notes = s.match(/[A-Ga-g][#b]?/g) ?? [];
  if (notes.length === 6 && notes.every(n => noteToPc(n) !== null)) return notes.map(n => n[0].toUpperCase() + n.slice(1)).join(' ');
  return s;
}

/** Put chords from a chord line onto the lyric line below, by column. */
export function mergeChordLine(chordLine: string, lyric: string): Segment[] {
  const marks = tokens(chordLine).map(t => ({ chord: chordToken(t.text), col: t.col, text: t.text })).filter(t => t.chord) as { chord: string; col: number }[];
  const extras = tokens(chordLine).filter(t => !chordToken(t.text) && REPEAT.test(t.text)).map(t => t.text);
  // A chord that lands one character into a word belongs to that word (common in pasted sheets).
  for (const m of marks) if (m.col > 0 && m.col < lyric.length && /\S/.test(lyric[m.col]) && /\S/.test(lyric[m.col - 1]) && (m.col < 2 || /\s/.test(lyric[m.col - 2]))) m.col--;
  const width = Math.max(lyric.length, ...marks.map(m => m.col + 1));
  const text = lyric.padEnd(width, ' ');
  const segs: Segment[] = [];
  if (marks.length && marks[0].col > 0) segs.push({ text: text.slice(0, marks[0].col) });
  marks.forEach((m, i) => segs.push({ chord: m.chord, text: text.slice(m.col, i + 1 < marks.length ? marks[i + 1].col : undefined) }));
  if (!marks.length) segs.push({ text: lyric });
  // Trailing padding only matters between chords; trim it off the end.
  const last = segs[segs.length - 1];
  last.text = last.text.replace(/\s+$/, '') + (extras.length ? ` ${extras.join(' ')}` : '');
  return segs;
}

function chordOnly(chordLine: string): { segments: Segment[]; bars?: number } {
  const segs: Segment[] = [];
  for (const t of tokens(chordLine)) {
    const c = chordToken(t.text);
    if (c) segs.push({ chord: c, text: ' ' });
    else if (REPEAT.test(t.text) && segs.length) segs[segs.length - 1].text = ` ${t.text.replace(/[()\s]/g, '')} `;
  }
  // Bar lines: "| Am G | C |" is 2 bars (Am and G share the first); "%" repeats the bar before.
  if (/\|/.test(chordLine)) {
    const groups = chordLine.split('|').map(g => g.trim()).filter(g => g && tokens(g).some(t => chordToken(t.text) || t.text === '%' || /^-+$/.test(t.text)));
    const rep = /x\s*(\d{1,2})|(\d{1,2})\s*x/i.exec(chordLine);
    if (groups.length) return { segments: segs, bars: groups.length * (rep ? Number(rep[1] ?? rep[2]) : 1) };
  }
  return { segments: segs };
}

export function looksLikeChordPro(src: string): boolean {
  return /^\s*\{\s*(title|t|artist|start_of_\w+|soc|sov|c|comment|define|capo|key)\s*[:}]/im.test(src)
    || /\[[A-G][^\]\s]{0,8}\][^\s[]/.test(src) && !/^\s*[A-G][^\s]*(\s+[A-G][^\s]*)+\s*$/m.test(src);
}

export function stripTags(src: string): string {
  return src.replace(/\r\n?/g, '\n').replace(/\[\/?(ch|tab)\]/g, '').replace(/ /g, ' ').replace(/\t/g, '    ');
}

/** `ownText`: text this app wrote (notes are marked "Note:"), read back exactly rather than guessed. */
export function importSheet(input: string, ownText = false): Sheet {
  const src = stripTags(input);
  if (looksLikeChordPro(src)) return parseChordPro(src);

  const meta: SheetMeta = {};
  const sections: Section[] = [];
  let cur: Section | null = null;
  const ensure = () => { if (!cur) { cur = { name: '', type: 'part', lines: [] }; sections.push(cur); } return cur; };
  const push = (l: Line) => ensure().lines.push(l);
  const lines = src.split('\n');

  // First line "Song Chords by Artist" (UG page title).
  const first = lines.findIndex(l => l.trim());
  const tm = first >= 0 ? /^(.+?)\s+(?:chords|tabs?|ukulele chords)\s+by\s+(.+)$/i.exec(lines[first].trim()) : null;
  if (tm) { meta.title = tm[1].trim(); meta.artist = tm[2].trim(); lines[first] = ''; }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+$/, '');
    if (!line.trim()) continue;
    if (isTabLine(line)) {
      const rows = [line];
      while (i + 1 < lines.length && (isTabLine(lines[i + 1]) || (lines[i + 1].trim() && /^\s*[|\d\s\-hpb/\\~x]+$/.test(lines[i + 1]) && /-{3}/.test(lines[i + 1])))) rows.push(lines[++i].replace(/\s+$/, ''));
      push({ kind: 'tab', id: '', rows });
      continue;
    }
    const h = headerName(line);
    if (h) { cur = { name: h, type: sectionType(h), lines: [] }; sections.push(cur); continue; }
    if (metaLine(line, meta)) continue;
    if (isChordLine(line)) {
      const next = lines[i + 1] ?? '';
      const hasChord = tokens(line).some(t => chordToken(t.text));
      // A chord line with bar lines ("| G | C |") is an instrumental row: it never sits over the words below it.
      if (hasChord && !/\|/.test(line) && next.trim() && !isChordLine(next) && !isTabLine(next) && !headerName(next) && !metaLine(next, { ...meta })) {
        push({ kind: 'lyric', id: '', segments: mergeChordLine(line, next.replace(/\s+$/, '')) });
        i++;
      } else { const c = chordOnly(line); push({ kind: 'lyric', id: '', segments: c.segments, ...(c.bars ? { bars: c.bars } : {}) }); }
      continue;
    }
    if (REPEAT.test(line.trim())) {
      const sec = ensure(); const prev = sec.lines[sec.lines.length - 1];
      if (prev?.kind === 'lyric') prev.segments[prev.segments.length - 1].text += ` ${line.trim()}`;
      continue;
    }
    push({ kind: 'lyric', id: '', segments: [{ text: line.trim() }] });
  }
  const defines = {};
  return { meta, defines, sections: assignIds(markNotes(sections, defines, ownText).filter(s => s.lines.length)) };
}
