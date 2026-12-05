// Bar-based song model: sections → rows → bars. Each bar holds chords on beats and the lyric fragment sung in it.
//
// Saved in the .cho file with bar notation, still readable by hand:
//   {x_bars: 1}
//   {start_of_verse: Verse 1}
//   and | [G]Slow water under the | [Cadd9]bridge to[D@3]night | - | x2
//   (2) and |   ← text before the first | is a pickup (sung before the bar line); (2) = it takes 2 beats
//   | (2) [D] | ← (2) at the start of a bar = a 2-beat bar; "-" or nothing = a rest; "x2" = play the row twice
//   {repeat: 2} right after a section start repeats the whole section.
//   [D@3] puts a chord on beat 3; without @ the chords of a bar are spread evenly (4/4: beats 1 and 3).
//   [G~355433] = this G with its own shape (frets low → high); {x_define: G …} inside a section = the shape for that part.
//   A bar line is a word break; a word that carries on over a bar line ends with ~ ("wa~ | ter").
import { parseChord } from './chords';
import { parseChordPro, parseDefine, parseInline, SECTION_RE, sectionType } from './chordpro';
import type { ChordShape, Sheet, SheetMeta, SongMeta, TimeSignature } from './model';
import { beatsPerBar, buildTimeline, chordCount, type TimedLine } from './timing';

export interface ChordAt { name: string; beat: number; at: number; shape?: string } // beat: 0-based within the bar; at: character in the bar's lyric; shape: this chord's own shape (key, e.g. "355433")
export interface Bar { beats?: number; chords: ChordAt[]; lyric: string } // beats: only for a bar of unusual length
export interface Pickup { text: string; beats: number; chords: ChordAt[] }
export interface Row { id: string; pickup?: Pickup; bars: Bar[]; repeat?: number; tab?: string[]; notesBefore?: string[]; play?: boolean; stop?: boolean; start?: boolean } // play: false = shown but skipped; stop: playback ends after this row; start: the song begins here (rows above are not played)
export interface SongSection { name: string; type: string; repeat?: number; rows: Row[]; play?: boolean; defines?: Record<string, ChordShape> } // defines: chord shapes for this part only
export interface BarSheet { meta: SheetMeta; defines: Record<string, ChordShape>; sections: SongSection[]; notesAfter: string[] }

export const isBarFormat = (src: string) => /^\s*\{\s*x_bars\s*:\s*1\s*\}\s*$/m.test(src);
export const barBeats = (bar: Bar, bpb: number) => bar.beats ?? bpb;
export const isInstrumental = (row: Row) => !row.bars.some(b => b.lyric.trim()) && !row.pickup?.text.trim();
/** A tab with no chords is shown but not played (no time) unless marked to play; any row or section can be skipped. */
export const isTabOnly = (row: Row) => !!row.tab && isInstrumental(row) && !row.bars.some(b => b.chords.length);
/** Which characters of a text are in (brackets): asides, instructions, backing vocals — not sung on the beat. */
export function asideMask(text: string): boolean[] {
  let depth = 0;
  return [...text].map(ch => { if (ch === '(') { depth++; return true; } if (ch === ')') { const was = depth > 0; depth = Math.max(0, depth - 1); return was; } return depth > 0; });
}
const sungText = (t: string) => { const m = asideMask(t); return [...t].filter((_, i) => !m[i]).join(''); };
/** A row whose words are all in (brackets) and that has no chords, e.g. "(let it ring)": shown, not played. */
export const isAside = (row: Row) => !row.bars.some(b => b.chords.length) && !row.pickup?.chords.length
  && [row.pickup?.text ?? '', ...row.bars.map(b => b.lyric)].some(t => t.includes('('))
  && ![row.pickup?.text ?? '', ...row.bars.map(b => b.lyric)].some(t => /[\p{L}\p{N}]/u.test(sungText(t)));
export const isPlayed = (row: Row, section?: SongSection) => section?.play !== false && (row.play ?? !(isTabOnly(row) || isAside(row)));
const NC = /^(N\.?C\.?)$/i;

/** Default beat of the k-th of n chords in a bar: spread evenly, on whole beats where possible. */
export function spreadBeat(k: number, n: number, beats: number): number {
  const b = (beats * k) / n;
  return Number.isInteger(b) ? b : Math.round(b * 2) / 2;
}

export function assignRowIds(sections: SongSection[]): SongSection[] {
  sections.forEach((s, si) => s.rows.forEach((r, ri) => { r.id = `s${si}.r${ri}`; }));
  return sections;
}

// ---------------------------------------------------------------- parse

/** One bar's text, e.g. " (2) [Am]made up [G@3]words " → Bar. The words end with a space unless they end in ~. */
export function parseBarText(raw: string, bpb: number): Bar {
  let t = raw.trim();
  let joined = false;
  if (t.endsWith('~')) { joined = true; t = t.slice(0, -1); }
  let beats: number | undefined;
  const len = /^\((\d{1,2})\)\s?/.exec(t);
  if (len) { beats = Number(len[1]); t = t.slice(len[0].length); }
  if (/^\s*-\s*$/.test(t)) t = '';
  const segs = parseInline(t);
  let lyric = '';
  const chords: { name: string; at: number; explicit?: number; shape?: string }[] = [];
  for (const s of segs) {
    if (s.chord !== undefined) {
      const m = /^(.*?)(?:@(\d+(?:\.\d+)?))?(?:~([xX\d.]+))?$/.exec(s.chord)!;
      chords.push({ name: m[1], at: lyric.length, explicit: m[2] ? Number(m[2]) - 1 : undefined, shape: m[3] });
    }
    lyric += s.text;
  }
  if (!lyric.trim()) lyric = '';
  else if (!joined && !/\s$/.test(lyric)) lyric += ' ';
  const b = beats ?? bpb;
  return { ...(beats ? { beats } : {}), lyric, chords: chords.map((c, k) => ({ name: c.name, at: Math.min(c.at, lyric.length), beat: c.explicit ?? spreadBeat(k, chords.length, b), ...(c.shape ? { shape: c.shape } : {}) })) };
}

/** A row line: "pickup | bar | bar | x2". Returns null if the line has no bar lines. */
export function parseRowLine(line: string, bpb: number): Omit<Row, 'id'> | null {
  if (!line.includes('|')) return null;
  const parts = line.split('|');
  let pickupRaw = parts[0];
  let bars = parts.slice(1);
  let repeat: number | undefined;
  const last = bars[bars.length - 1] ?? '';
  const rep = /^\s*x\s*(\d{1,2})\s*$/i.exec(last);
  if (rep) { repeat = Number(rep[1]); bars = bars.slice(0, -1); }
  else if (!last.trim()) bars = bars.slice(0, -1); // the closing bar line
  const row: Omit<Row, 'id'> = { bars: bars.map(b => parseBarText(b, bpb)) };
  if (repeat && repeat > 1) row.repeat = repeat;
  if (pickupRaw.trim()) {
    let beats = 1;
    const len = /^\s*\((\d{1,2})\)\s?/.exec(pickupRaw);
    if (len) { beats = Number(len[1]); pickupRaw = pickupRaw.slice(len[0].length); }
    const p = parseBarText(pickupRaw, beats);
    row.pickup = { text: p.lyric || `${pickupRaw.trim()} `, beats, chords: p.chords.map(c => ({ ...c, beat: 0 })) };
  }
  return row;
}

/** Read a bar-format .cho file. */
export function parseBarSheet(src: string, ts: TimeSignature = '4/4'): BarSheet {
  const meta: SheetMeta = {};
  const defines: Record<string, ChordShape> = {};
  const sections: SongSection[] = [];
  let cur: SongSection | null = null;
  let notes: string[] = [];
  let tab: string[] | null = null; let pendingTab: string[] | undefined;
  let justStarted = false;
  let pendingPlay: boolean | undefined;
  let pendingStop = false;
  let pendingStart = false; let hasStart = false;
  let lastRow: Row | null = null;
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  // The time signature in the file wins (it is needed to read bar lengths).
  const tsLine = lines.map(l => /^\s*\{\s*time\s*:\s*(4\/4|3\/4|6\/8)\s*\}/i.exec(l)).find(Boolean);
  const bpb = beatsPerBar((tsLine?.[1] as TimeSignature) ?? ts);
  const section = (name: string, type: string) => { cur = { name, type, rows: [] }; sections.push(cur); justStarted = true; return cur; };
  const ensure = () => cur ?? section('', 'part');

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const d = /^\s*\{\s*([\w-]+)\s*(?::\s*(.*?))?\s*\}\s*$/.exec(line);
    if (tab) {
      if (d && /^(end_of_tab|eot)$/i.test(d[1])) { pendingTab = tab; tab = null; } else tab.push(raw);
      continue;
    }
    if (d) {
      const key = d[1].toLowerCase(); const val = (d[2] ?? '').trim();
      if (key === 'title' || key === 't') meta.title = val;
      else if (key === 'artist' || key === 'subtitle' || key === 'st') meta.artist ??= val;
      else if (key === 'key') meta.key = val;
      else if (key === 'capo') meta.capo = Number(val) || 0;
      else if (key === 'tempo' || key === 'bpm') meta.bpm = Number(val) || undefined;
      else if (key === 'time') { if (['4/4', '3/4', '6/8'].includes(val)) meta.timeSignature = val as TimeSignature; }
      else if (key === 'tuning') meta.tuning = val;
      else if (key === 'define') { const def = parseDefine(val); if (def) defines[def[0]] = def[1]; }
      else if (key === 'x_define') { const def = parseDefine(val); const c = cur as SongSection | null; if (def && c) c.defines = { ...c.defines, [def[0]]: def[1] }; }
      else if (key === 'start_of_tab' || key === 'sot') tab = [];
      else if (key === 'x_stop') pendingStop = true;
      else if (key === 'x_start' || key === 'start_of_song') pendingStart = true;
      else if (key === 'end_of_song') { if (lastRow) lastRow.stop = true; } // read as a stop after the row before it
      else if (key === 'x_skip') pendingPlay = false;
      else if (key === 'x_play') pendingPlay = true;
      else if (key === 'x_skip_section') { const c = cur as SongSection | null; if (c) c.play = false; }
      else if (key === 'repeat') { const n = Number(val); if (n > 1) { const c = cur as SongSection | null; if (justStarted && c) c.repeat = n; } }
      else if (key === 'soc') section(val || 'Chorus', 'chorus');
      else if (key === 'sov') section(val || 'Verse', 'verse');
      else if (key === 'sob') section(val || 'Bridge', 'bridge');
      else if (key.startsWith('start_of_')) { const t = key.slice(9); section(val || t[0].toUpperCase() + t.slice(1), t === 'part' ? sectionType(val) : t); }
      else if (key.startsWith('end_of_') || ['eoc', 'eov', 'eob'].includes(key)) cur = null;
      else if (key === 'comment' || key === 'c' || key === 'comment_italic' || key === 'ci') notes.push(val);
      continue;
    }
    if (!line.trim()) continue;
    const parsed = parseRowLine(line, bpb) ?? { bars: [parseBarText(line, bpb)] }; // a line without bar lines is one bar
    // A "chord" at the start of a row that is really a section name ("[Chorus]", from an old import) starts that section.
    const first = parsed.bars[0]?.chords[0];
    if (first && first.at === 0 && !parseChord(first.name) && !NC.test(first.name) && SECTION_RE.test(first.name)) {
      parsed.bars[0].chords.shift();
      section(first.name, sectionType(first.name));
    }
    const row: Row = { id: '', ...parsed };
    if (notes.length) { row.notesBefore = notes; notes = []; }
    if (pendingTab) { row.tab = pendingTab; pendingTab = undefined; }
    if (pendingPlay !== undefined) { row.play = pendingPlay; pendingPlay = undefined; }
    if (pendingStop) { row.stop = true; pendingStop = false; }
    if (pendingStart) { if (!hasStart) row.start = true; hasStart = true; pendingStart = false; }
    ensure().rows.push(row); lastRow = row;
    justStarted = false;
  }
  if (pendingTab) ensure().rows.push({ id: '', tab: pendingTab, bars: [{ lyric: '', chords: [] }, { lyric: '', chords: [] }, { lyric: '', chords: [] }, { lyric: '', chords: [] }] });
  return { meta, defines, sections: assignRowIds(sections.filter(s => s.rows.length || s.name)), notesAfter: notes };
}

// ---------------------------------------------------------------- write

function chordToken(c: ChordAt, k: number, n: number, beats: number): string {
  const at = Math.abs(c.beat - spreadBeat(k, n, beats)) < 1e-6 ? '' : `@${+(c.beat + 1).toFixed(2)}`;
  return `[${c.name}${at}${c.shape ? `~${c.shape}` : ''}]`;
}
const defineLine = (key: string, name: string, s: ChordShape) =>
  `{${key}: ${name} base-fret ${s.baseFret} frets ${s.frets.map(f => (f < 0 ? 'x' : f === 0 ? '0' : String(f - s.baseFret + 1))).join(' ')}}`;

/** A bar's text. `joinNext`: the last word carries on into the next bar (written with ~). */
export function barText(bar: Bar, bpb: number, joinNext = false): string {
  const beats = barBeats(bar, bpb);
  const sorted = [...bar.chords].sort((a, b) => a.at - b.at || a.beat - b.beat);
  let out = ''; let pos = 0;
  sorted.forEach((c, k) => { out += bar.lyric.slice(pos, c.at) + chordToken(c, k, sorted.length, beats); pos = c.at; });
  out += bar.lyric.slice(pos);
  out = out.replace(/\|/g, '¦').trim(); // a | inside the words would read as a bar line
  if (!out) out = '-';
  else if (joinNext) out += '~';
  return (bar.beats ? `(${bar.beats}) ` : '') + out;
}

/** Does a bar's last word carry on into the next bar (no space between them)? */
const joins = (a: string, b: string | undefined) => !!a && !!b && !/\s$/.test(a) && !/^\s/.test(b);

export function rowText(row: Row, bpb: number): string {
  let pickup = '';
  if (row.pickup) {
    let p = ''; let pos = 0;
    for (const c of [...row.pickup.chords].sort((a, b) => a.at - b.at)) { p += row.pickup.text.slice(pos, c.at) + `[${c.name}]`; pos = c.at; }
    p += row.pickup.text.slice(pos);
    p = p.replace(/\|/g, '¦');
    p = p.trim() + (joins(row.pickup.text, row.bars[0]?.lyric) ? '~' : '');
    pickup = (row.pickup.beats !== 1 ? `(${row.pickup.beats}) ` : '') + p + ' ';
  }
  const bars = row.bars.map((b, i) => barText(b, bpb, joins(b.lyric, row.bars[i + 1]?.lyric)));
  return `${pickup}| ${bars.join(' | ')} |${row.repeat && row.repeat > 1 ? ` x${row.repeat}` : ''}`;
}

export function serializeBarSheet(sheet: BarSheet, ts: TimeSignature = '4/4'): string {
  const out: string[] = [];
  const m = sheet.meta;
  const time = m.timeSignature ?? ts;
  if (m.title) out.push(`{title: ${m.title}}`);
  if (m.artist) out.push(`{artist: ${m.artist}}`);
  if (m.key) out.push(`{key: ${m.key}}`);
  if (m.capo) out.push(`{capo: ${m.capo}}`);
  if (m.tuning) out.push(`{tuning: ${m.tuning}}`);
  if (m.bpm) out.push(`{tempo: ${m.bpm}}`);
  out.push(`{time: ${time}}`, '{x_bars: 1}');
  const bpb = beatsPerBar(time);
  for (const [name, s] of Object.entries(sheet.defines)) out.push(defineLine('define', name, s));
  for (const s of sheet.sections) {
    out.push('');
    const env = s.name ? (/^[a-z]+$/.test(s.type) ? s.type : 'part') : '';
    if (env) out.push(`{start_of_${env}: ${s.name}}`);
    if (s.repeat && s.repeat > 1) out.push(`{repeat: ${s.repeat}}`);
    if (s.play === false) out.push('{x_skip_section}');
    for (const [name, d] of Object.entries(s.defines ?? {})) out.push(defineLine('x_define', name, d));
    for (const r of s.rows) {
      for (const n of r.notesBefore ?? []) out.push(`{comment: ${n}}`);
      if (r.start) out.push('{x_start}');
      if (r.stop) out.push('{x_stop}');
      if (r.play === false) out.push('{x_skip}'); else if (r.play === true && (isTabOnly(r) || isAside(r))) out.push('{x_play}');
      if (r.tab) out.push('{start_of_tab}', ...r.tab, '{end_of_tab}');
      out.push(rowText(r, bpb));
    }
    if (env) out.push(`{end_of_${env}}`);
  }
  for (const n of sheet.notesAfter) out.push(`{comment: ${n}}`);
  return out.join('\n').trim() + '\n';
}

// ---------------------------------------------------------------- from the old line format

/** Split words of `text` into `n` parts with the given weights (keeps spaces with the words). */
export function splitWords(text: string, weights: number[]): string[] {
  const n = weights.length;
  if (n <= 1) return [text];
  const words = text.match(/\S+\s*|\s+/g) ?? [];
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const out: string[] = Array.from({ length: n }, () => '');
  let acc = 0; let w = 0; const len = text.length || 1;
  let pos = 0;
  for (const word of words) {
    // the word goes to the part its middle falls in
    const mid = (pos + word.length / 2) / len;
    while (w < n - 1 && mid > (acc + weights[w]) / total) { acc += weights[w]; w++; }
    out[w] += word; pos += word.length;
  }
  return out;
}

const REPEAT_TEXT = /^\s*(\(?x\s*\d{1,2}\)?|\d{1,2}\s*x)?\s*$/i;

/** One old timed line → a row of bars with the same timing (bars + rest), chords on their beats. */
function lineToRow(t: TimedLine, bpb: number): Row {
  const line = t.line;
  const bars: Bar[] = Array.from({ length: t.bars + t.rest }, () => ({ lyric: '', chords: [] }));
  if (line.kind === 'tab') return { id: '', tab: line.rows, bars };
  const segs = line.segments;
  const chords = chordCount(line);
  const chordOnly = chords > 0 && segs.every(s => REPEAT_TEXT.test(s.text));
  // An instrumental line marked "x2" without other timing: the sequence plays twice (one bar per chord).
  if (chordOnly) {
    const rep = /x\s*(\d{1,2})|(\d{1,2})\s*x/i.exec(segs.map(s => s.text).join(' '));
    const n = rep ? Number(rep[1] ?? rep[2]) : 1;
    if (n > 1 && t.bars === chords * n && !t.rest) {
      const row: Row = { id: '', bars: segs.filter(s => s.chord !== undefined).map(s => ({ lyric: '', chords: [{ name: s.chord!, beat: 0, at: 0 }] })), repeat: n };
      return row;
    }
  }
  const row: Row = { id: '', bars };
  if (!chords) {
    // A sung line without chords: its words spread over its sung bars.
    const text = segs.map(s => s.text).join('').trim();
    splitWords(text, Array(t.bars).fill(1)).forEach((p, i) => { bars[i].lyric = p; });
    return row;
  }
  segs.forEach((s, i) => {
    const sb = t.segmentBeats[i];
    if (sb === null) { if (s.text.trim()) row.pickup = { text: s.text, beats: 1, chords: [] }; return; }
    const startBar = Math.min(bars.length - 1, Math.floor(sb / bpb + 1e-9));
    const beatInBar = +(sb - startBar * bpb).toFixed(4);
    // Where the next chord starts: the segment's words spread over the bars until then.
    let end = t.singBeats;
    for (let j = i + 1; j < segs.length; j++) if (t.segmentBeats[j] !== null) { end = t.segmentBeats[j]!; break; }
    const text = chordOnly ? '' : s.text;
    const lastBar = Math.max(startBar, Math.ceil(end / bpb - 1e-9) - 1);
    const span: number[] = [];
    for (let b = startBar; b <= lastBar; b++) span.push(Math.min(end, (b + 1) * bpb) - Math.max(sb, b * bpb));
    const parts = splitWords(text, span.map(x => Math.max(x, 0.001)));
    bars[startBar].chords.push({ name: s.chord!, beat: beatInBar, at: bars[startBar].lyric.length });
    parts.forEach((p, k) => { bars[startBar + k].lyric += p; });
  });
  bars.forEach(b => { if (!b.lyric.trim()) b.lyric = ''; });
  return row;
}

/** Convert an old-format sheet (lines, 1 bar per chord, per-line bar/rest overrides) to bars with the same timing. */
export function legacyToBars(sheet: Sheet, meta: Pick<SongMeta, 'timeSignature' | 'barOverrides'> & { restOverrides?: Record<string, number> }): BarSheet {
  const bpb = beatsPerBar(meta.timeSignature);
  const timed = new Map(buildTimeline(sheet.sections, meta).map(t => [t.line.id, t]));
  let notes: string[] = [];
  const sections: SongSection[] = sheet.sections.map(s => ({
    name: s.name, type: s.type,
    rows: s.lines.flatMap(l => {
      if (l.kind === 'comment') { notes.push(l.text); return []; }
      const row = lineToRow(timed.get(l.id)!, bpb);
      if (notes.length) { row.notesBefore = notes; notes = []; }
      return [row];
    }),
  }));
  return { meta: sheet.meta, defines: sheet.defines, sections: assignRowIds(sections.filter(s => s.rows.length || s.name)), notesAfter: notes };
}

/** Load any .cho (bar format, or old format converted on the fly). */
export function loadBarSheet(src: string, meta: Pick<SongMeta, 'timeSignature' | 'barOverrides'> & { restOverrides?: Record<string, number> }): BarSheet {
  if (isBarFormat(src)) return parseBarSheet(src, meta.timeSignature);
  return legacyToBars(parseChordPro(src), meta);
}

/** All chord names in order of first use. */
export function barChordsUsed(sheet: BarSheet): string[] {
  const seen = new Set<string>();
  for (const s of sheet.sections) for (const r of s.rows) {
    for (const c of r.pickup?.chords ?? []) seen.add(c.name);
    for (const b of r.bars) for (const c of b.chords) seen.add(c.name);
  }
  return [...seen].filter(c => !NC.test(c) && parseChord(c));
}

/** The same song with every tab row played (the old timing): used to check a conversion lost nothing. */
export function withTabsPlayed(sheet: BarSheet): BarSheet {
  return { ...sheet, sections: sheet.sections.map(s => ({ ...s, rows: s.rows.map(r => ((isTabOnly(r) || isAside(r)) && r.play === undefined ? { ...r, play: true } : r)) })) };
}

/** Where the song begins (the row with the start marker), as section and row; null = the top. */
export function startAt(sheet: BarSheet): { s: number; r: number } | null {
  for (let s = 0; s < sheet.sections.length; s++) { const r = sheet.sections[s].rows.findIndex(x => x.start); if (r >= 0) return { s, r }; }
  return null;
}
/** A row above the start marker: shown, but not played. */
export function isBeforeStart(sheet: BarSheet, s: number, r: number): boolean {
  const st = startAt(sheet);
  return !!st && (s < st.s || (s === st.s && r < st.r));
}
