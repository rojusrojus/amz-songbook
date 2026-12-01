// ChordPro: the saved form of a song sheet.
import type { ChordShape, Line, Section, Segment, Sheet, SheetMeta, TimeSignature } from './model';

const SECTION_WORDS = 'intro|verse|pre-?chorus|chorus|bridge|outro|solo|interlude|instrumental|hook|refrain|coda|ending|break|riff|tag|part';
export const SECTION_RE = new RegExp(`^(${SECTION_WORDS})\\b`, 'i');

export function sectionType(name: string): string {
  const m = SECTION_RE.exec(name.trim());
  if (!m) return 'part';
  const w = m[1].toLowerCase().replace('-', '');
  return w === 'prechorus' ? 'prechorus' : w;
}

/** Give every line a stable id from its position: s<section>.l<line>. */
export function assignIds(sections: Section[]): Section[] {
  sections.forEach((s, si) => s.lines.forEach((l, li) => { l.id = `s${si}.l${li}`; }));
  return sections;
}

/** Split "[Am]Hello [G]world" into segments. */
export function parseInline(line: string): Segment[] {
  const segs: Segment[] = [];
  const re = /\[([^\]]*)\]/g;
  let last = 0; let chord: string | undefined; let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const text = line.slice(last, m.index);
    if (chord !== undefined || text) segs.push(chord !== undefined ? { chord, text } : { text });
    chord = m[1].trim(); last = re.lastIndex;
  }
  const tail = line.slice(last);
  if (chord !== undefined || tail || !segs.length) segs.push(chord !== undefined ? { chord, text: tail } : { text: tail });
  return segs;
}

export function parseDefine(value: string): [string, ChordShape] | null {
  // {define: F9 base-fret 1 frets 1 x 3 2 1 3}
  const m = /^(\S+)\s+(?:base-fret\s+(\d+)\s+)?frets\s+(.+)$/i.exec(value.trim());
  if (!m) return null;
  const base = Number(m[2] ?? 1);
  const raw = m[3].trim().split(/\s+/).slice(0, 6);
  if (raw.length !== 6) return null;
  const frets = raw.map(f => (/^[x-]$/i.test(f) ? -1 : Number(f)));
  if (frets.some(f => Number.isNaN(f))) return null;
  // ChordPro frets are relative to base-fret (1 = the base fret); 0 stays open.
  return [m[1], { frets: frets.map(f => (f > 0 ? f + base - 1 : f)), baseFret: base }];
}

export function parseChordPro(src: string): Sheet {
  const meta: SheetMeta = {};
  const defines: Record<string, ChordShape> = {};
  const sections: Section[] = [];
  let cur: Section | null = null;
  let pendingBars: number | undefined;
  let tab: string[] | null = null;
  const section = (name: string, type?: string) => { cur = { name, type: type ?? sectionType(name), lines: [] }; sections.push(cur); return cur; };
  const ensure = () => cur ?? section('', 'part');
  const push = (l: Line) => { if (pendingBars && l.kind !== 'comment') { (l as { bars?: number }).bars = pendingBars; pendingBars = undefined; } ensure().lines.push(l); };

  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const d = /^\s*\{\s*([\w-]+)\s*(?::\s*(.*?))?\s*\}\s*$/.exec(line);
    if (tab) {
      if (d && /^(end_of_tab|eot)$/i.test(d[1])) { push({ kind: 'tab', id: '', rows: tab }); tab = null; }
      else tab.push(raw);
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
      else if (key === 'bars') pendingBars = Number(val) || undefined;
      else if (key === 'define') { const def = parseDefine(val); if (def) defines[def[0]] = def[1]; }
      else if (key === 'start_of_tab' || key === 'sot') tab = [];
      else if (key === 'soc') section(val || 'Chorus', 'chorus');
      else if (key === 'sov') section(val || 'Verse', 'verse');
      else if (key === 'sob') section(val || 'Bridge', 'bridge');
      else if (key.startsWith('start_of_')) { const t = key.slice(9); section(val || t[0].toUpperCase() + t.slice(1), t === 'part' ? sectionType(val) : t); }
      else if (key.startsWith('end_of_') || ['eoc', 'eov', 'eob'].includes(key)) cur = null;
      else if (key === 'comment' || key === 'c' || key === 'comment_italic' || key === 'ci') {
        if (SECTION_RE.test(val) && val.length < 30) section(val); else push({ kind: 'comment', id: '', text: val });
      }
      continue; // unknown directives are ignored
    }
    if (!line.trim()) continue;
    const header = /^\s*\[([^\]]+)\]\s*:?\s*$/.exec(line);
    if (header && SECTION_RE.test(header[1])) { section(header[1].trim()); continue; }
    push({ kind: 'lyric', id: '', segments: parseInline(line) });
  }
  if (tab) push({ kind: 'tab', id: '', rows: tab });
  return { meta, defines, sections: assignIds(sections.filter(s => s.lines.length || s.name)) };
}

function defineText(name: string, s: ChordShape) {
  const rel = s.frets.map(f => (f < 0 ? 'x' : f === 0 ? '0' : String(f - s.baseFret + 1)));
  return `{define: ${name} base-fret ${s.baseFret} frets ${rel.join(' ')}}`;
}

export function segmentsToInline(segs: Segment[]): string {
  return segs.map(s => (s.chord !== undefined ? `[${s.chord}]` : '') + s.text).join('');
}

export function serializeChordPro(sheet: Sheet): string {
  const out: string[] = [];
  const m = sheet.meta;
  if (m.title) out.push(`{title: ${m.title}}`);
  if (m.artist) out.push(`{artist: ${m.artist}}`);
  if (m.key) out.push(`{key: ${m.key}}`);
  if (m.capo) out.push(`{capo: ${m.capo}}`);
  if (m.tuning) out.push(`{tuning: ${m.tuning}}`);
  if (m.bpm) out.push(`{tempo: ${m.bpm}}`);
  if (m.timeSignature) out.push(`{time: ${m.timeSignature}}`);
  for (const [name, s] of Object.entries(sheet.defines)) out.push(defineText(name, s));
  for (const s of sheet.sections) {
    out.push('');
    const env = s.name ? `start_of_${/^[a-z]+$/.test(s.type) ? s.type : 'part'}` : '';
    if (env) out.push(`{${env}: ${s.name}}`);
    for (const l of s.lines) {
      if (l.kind !== 'comment' && l.bars) out.push(`{bars: ${l.bars}}`);
      if (l.kind === 'lyric') out.push(segmentsToInline(l.segments));
      else if (l.kind === 'tab') out.push('{start_of_tab}', ...l.rows, '{end_of_tab}');
      else out.push(`{comment: ${l.text}}`);
    }
    if (env) out.push(`{end_of_${env.slice(9)}}`);
  }
  return out.join('\n').trim() + '\n';
}

/** All chord names used in a sheet, in order of first use. */
export function chordsUsed(sheet: Sheet): string[] {
  const seen = new Set<string>();
  for (const s of sheet.sections) for (const l of s.lines) if (l.kind === 'lyric') for (const g of l.segments) if (g.chord) seen.add(g.chord);
  return [...seen];
}
