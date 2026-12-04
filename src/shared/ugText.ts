// "Chords over lyrics" text, the way Ultimate Guitar and most chord sites show a sheet, both ways:
// toUG writes it from the song; fromUG reads an edited version back into the song, keeping the bars, rests and chord
// beats of every row whose chords did not change (only its words are updated).
import { assignRowIds, barBeats, isInstrumental, legacyToBars, splitWords, type BarSheet, type Row } from './bars';
import { displayChord } from './chords';
import { importSheet } from './importer';
import type { TimeSignature } from './model';
import { beatsPerBar } from './timing';

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

/** A chord line over a lyric line: each chord at the column of its syllable (pushed right if they would touch). */
function chordOver(lyric: string, chords: { name: string; at: number }[]): [string, string] {
  let line = '';
  for (const c of chords) {
    const col = Math.max(c.at, line.length ? line.length + 1 : 0);
    line = line.padEnd(col, ' ') + c.name;
  }
  return [line.replace(/\s+$/, ''), lyric.replace(/\s+$/, '')];
}

export interface UgOptions { transpose?: number; simplify?: boolean; capo?: number; tuning?: string; title?: string; artist?: string;
  /** For posting: notes as written. Otherwise each note starts with "Note:" so it reads back as a note. */ forPosting?: boolean;
  /**
   * For submitting to Ultimate Guitar (their Tablature Guide): repeated sections and sung rows written out in full
   * (no "Chorus x2" references), parts that come back numbered ([Verse 1], [Verse 2]), notes in brackets.
   */
  forSubmission?: boolean }

/** The song as chords-over-lyrics text (Ultimate Guitar style). With transpose/simplify, chords are shown as played. */
export function toUG(sheet: BarSheet, ts: TimeSignature, o: UgOptions = {}): string {
  const bpb = beatsPerBar(ts);
  const name = (c: string) => (o.transpose || o.simplify ? displayChord(c, o.transpose ?? 0, !!o.simplify) : c);
  const out: string[] = [];
  if (o.title) out.push(`${o.title}${o.artist ? ` - ${o.artist}` : ''}`, '');
  if (o.capo) out.push(`Capo: ${ordinal(o.capo)} fret`);
  if (o.tuning && o.tuning !== 'E A D G B E') out.push(`Tuning: ${o.tuning}`);
  if (out.length) out.push('');
  const sub = !!o.forSubmission;
  const note = (n: string) => (sub ? (/^[([].*[)\]]$/.test(n.trim()) ? n : `(${n.replace(/^note\s*:\s*/i, '')})`) : o.forPosting || /^note\s*:/i.test(n) ? n : `Note: ${n}`);
  // Submission: every pass of a repeated section is written out; a part name used more than once gets numbered.
  const passes = sheet.sections.flatMap(s => Array.from({ length: sub ? Math.max(1, s.repeat ?? 1) : 1 }, () => s));
  const used = new Map<string, number>(); for (const s of passes) if (s.name) used.set(s.name, (used.get(s.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  const header = (s: (typeof passes)[number]) => {
    if (!sub) return `[${s.name}${s.repeat && s.repeat > 1 ? ` x${s.repeat}` : ''}]`;
    const k = (seen.get(s.name) ?? 0) + 1; seen.set(s.name, k);
    return `[${s.name}${(used.get(s.name) ?? 0) > 1 && !/\d$/.test(s.name) ? ` ${k}` : ''}]`;
  };
  for (const s of passes) {
    if (s.name) out.push(header(s));
    for (const r of s.rows) {
      for (const n of r.notesBefore ?? []) out.push(note(n));
      if (r.tab) out.push(...r.tab);
      const rep = r.repeat && r.repeat > 1 ? `  x${r.repeat}` : '';
      if (isInstrumental(r)) {
        if (r.tab && !r.bars.some(b => b.chords.length)) continue; // the tab says it all; its bars are kept on read-back
        // Instrumental: one bar each between bar lines; several chords in a bar share it.
        const bars = r.bars.map(b => {
          const cs = [...b.chords].sort((x, y) => x.beat - y.beat).map(c => name(c.name));
          const body = cs.length ? cs.join(' ') : '%';
          return ` ${body.padEnd(Math.max(4, barBeats(b, bpb)), ' ')} `; // always a space before the bar line
        });
        out.push(`|${bars.join('|')}|${rep}`);
        continue;
      }
      // A lyric row: pickup + the words of every bar, chords over their syllables.
      let lyric = r.pickup?.text ?? '';
      const chords: { name: string; at: number }[] = (r.pickup?.chords ?? []).map(c => ({ name: name(c.name), at: c.at }));
      for (const b of r.bars) {
        const off = lyric.length;
        for (const c of [...b.chords].sort((x, y) => x.at - y.at || x.beat - y.beat)) chords.push({ name: name(c.name), at: off + c.at });
        lyric += b.lyric;
      }
      const [cl, ll] = chordOver(lyric, chords);
      if (sub) { // sung lines are written out every time
        for (let k = 0; k < Math.max(1, r.repeat ?? 1); k++) { if (cl) out.push(cl); out.push(ll || ' '); }
        continue;
      }
      if (cl) out.push(cl + rep);
      out.push(ll || (cl ? '' : ' '));
      if (!cl && rep) out[out.length - 1] += rep;
    }
    out.push('');
  }
  for (const n of sheet.notesAfter) out.push(note(n));
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** Things Ultimate Guitar's moderators may reject in the submission text, in plain words (empty = looks fine). */
export function ugWarnings(text: string): string[] {
  const w: string[] = [];
  const lines = text.split('\n');
  const isChordLine = (l: string) => l.trim() !== '' && l.trim().split(/\s+/).every(t => /^(\||%|x\d+|N\.?C\.?|[A-G][#b]?[^\s|]*)$/.test(t) || /^\|.*\|/.test(t));
  const odd = new Set<string>();
  let since = 0; let streakAt = -1;
  lines.forEach((l, i) => {
    if (/^\[.*\]$/.test(l.trim()) || !l.trim() || /^\(.*\)$/.test(l.trim())) { since = 0; return; }
    if (/^\s*[A-Ga-g][#b]?\s*\|.*[-\d]/.test(l) || /^[\d\s&+|.-]+$/.test(l)) { since = 0; return; } // a tab line or a count line
    if (isChordLine(l)) {
      since = 0;
      for (const t of l.trim().split(/\s+/)) if (/^[A-G]/.test(t) && !/^[A-G][#b]?(m|maj|min|dim|aug|sus|add|M)?\d{0,2}(sus\d|add\d{1,2}|maj\d|b5|#5|b9|#9|#11|b13|\(.*\))*(\/[A-G][#b]?)?$/.test(t)) odd.add(t);
      return;
    }
    since++;
    if (since === 5 && streakAt < 0) streakAt = i + 1;
  });
  if (streakAt > 0) w.push(`Line ${streakAt}: more than 4 sung lines without a chord line. UG wants chords at least every 4th line, even when they repeat.`);
  if (odd.size) w.push(`Uncommon chord names UG may not recognise: ${[...odd].join(', ')}. Add a fingering at the top ("Chord – frets") or use a common name.`);
  if (/^\s*$/.test(text.replace(/^\[.*\]$/gm, ''))) w.push('The sheet is empty.');
  if (/\bUG\b|ultimate[- ]?guitar|tabbed by|transcribed by|tab by/i.test(text)) w.push('The sheet mentions another source (UG, "tabbed by"…). UG rejects copies of other users\' tabs: submit only your own arrangement, and take credits out of the notes.');
  return w;
}

// ---------------------------------------------------------------- reading an edited version back

const chordSeq = (r: Row) => [...(r.pickup?.chords ?? []).map(c => c.name), ...r.bars.flatMap(b => [...b.chords].sort((x, y) => x.beat - y.beat).map(c => c.name))].join(' ');
const words = (r: Row) => ((r.pickup?.text ?? '') + r.bars.map(b => b.lyric).join('')).replace(/\s+/g, ' ').trim();

/** The words between chords, in time order: [before the first chord, after chord 1, after chord 2, …]. */
function segmentTexts(r: Row): string[] {
  const segs = [r.pickup?.text ?? ''];
  for (const b of r.bars) {
    const cs = [...b.chords].sort((x, y) => x.at - y.at || x.beat - y.beat);
    let pos = 0;
    for (const c of cs) { segs[segs.length - 1] += b.lyric.slice(pos, c.at); segs.push(''); pos = c.at; }
    segs[segs.length - 1] += b.lyric.slice(pos);
  }
  return segs;
}

/** Keep a row's bars, rests and chord beats; put new words in, segment by segment (words between the same chords). */
export function rewordRow(old: Row, fresh: Row): Row {
  const next: Row = structuredClone(old);
  const newSegs = segmentTexts(fresh);
  // Where each old segment's words sat: (bar, characters) pieces, in time order. Segment 0 may start in the pickup (bar -1).
  const pieces: { bar: number; len: number }[][] = [[]];
  if (old.pickup) pieces[0].push({ bar: -1, len: old.pickup.text.length });
  old.bars.forEach((b, bi) => {
    const cs = [...b.chords].sort((x, y) => x.at - y.at || x.beat - y.beat);
    let pos = 0;
    for (const c of cs) { pieces[pieces.length - 1].push({ bar: bi, len: c.at - pos }); pieces.push([]); pos = c.at; }
    pieces[pieces.length - 1].push({ bar: bi, len: b.lyric.length - pos });
  });
  // Rebuild every bar's words in order; chords sit where their segment starts in the bar.
  next.bars.forEach(b => { b.lyric = ''; });
  const order = next.bars.map(b => [...b.chords].sort((x, y) => x.at - y.at || x.beat - y.beat));
  let pickupText = '';
  const chordCursor = next.bars.map(() => 0);
  pieces.forEach((ps, k) => {
    const text = newSegs[k] ?? '';
    const parts = ps.length ? splitWords(text, ps.map(p => Math.max(p.len, 0.001))) : [text];
    ps.forEach((p, i) => {
      if (p.bar < 0) { pickupText += parts[i]; return; }
      const b = next.bars[p.bar];
      if (i === 0 && k > 0) { const c = order[p.bar][chordCursor[p.bar]++]; if (c) c.at = b.lyric.length; }
      b.lyric += parts[i];
    });
  });
  if (old.pickup) { if (pickupText.trim()) next.pickup = { ...old.pickup, text: pickupText }; else delete next.pickup; }
  next.bars.forEach(b => { if (!b.lyric.trim()) b.lyric = ''; b.chords.forEach(c => { c.at = Math.min(c.at, b.lyric.length); }); });
  return next;
}

/**
 * Read chords-over-lyrics text back into the song. Rows are matched in order (an inserted or deleted line does not
 * shift the others): same chords → the old row's rhythm is kept with the new words; different chords → the row is
 * read fresh (one bar per chord).
 */
export function fromUG(text: string, old: BarSheet, ts: TimeSignature): { sheet: BarSheet; meta: { capo?: number; tuning?: string } } {
  const imported = importSheet(text, true);
  const fresh = legacyToBars({ ...imported, meta: {} }, { timeSignature: ts, barOverrides: {} });
  // "[Chorus x2]" → a section played twice
  for (const s of fresh.sections) {
    const m = /^(.*?)\s*[x×]\s*(\d{1,2})$/i.exec(s.name);
    if (m) { s.name = m[1]; s.repeat = Number(m[2]); }
  }
  // Sections keep their "not played" mark (it is not part of the chords-over-lyrics text).
  fresh.sections.forEach((s, i) => { const o = old.sections.find((x, j) => x.name === s.name && (j === i || !s.name)) ?? old.sections[i]; if (o?.play === false && o.name === s.name) s.play = false; });
  const oldRows = old.sections.flatMap(s => s.rows);
  let ptr = 0;
  for (const s of fresh.sections) s.rows = s.rows.map(r => {
    if (r.notesBefore) r.notesBefore = r.notesBefore.map(n => n.replace(/^note:\s*/i, ''));
    // A trailing "x2" on a row's chords or words is a row repeat.
    const lastBar = r.bars[r.bars.length - 1];
    const rep = lastBar && /\s*\bx(\d{1,2})\s*$/i.exec(lastBar.lyric);
    if (rep) { lastBar.lyric = lastBar.lyric.slice(0, rep.index) + ' '; if (!lastBar.lyric.trim()) lastBar.lyric = ''; r.repeat = Number(rep[1]); }
    for (let k = ptr; k < Math.min(oldRows.length, ptr + 4); k++) {
      const o = oldRows[k];
      if (chordSeq(o) !== chordSeq(r) || isInstrumental(o) !== isInstrumental(r)) continue;
      ptr = k + 1;
      const kept: Row = words(o) === words(r) ? structuredClone(o) : rewordRow(o, r);
      kept.repeat = r.repeat ?? (isInstrumental(o) ? o.repeat : undefined);
      if (!kept.repeat) delete kept.repeat;
      kept.notesBefore = r.notesBefore; if (!kept.notesBefore) delete kept.notesBefore;
      if (r.tab) kept.tab = r.tab;
      return kept;
    }
    return r;
  });
  return { sheet: { ...fresh, defines: { ...old.defines, ...fresh.defines }, sections: assignRowIds(fresh.sections) }, meta: { capo: imported.meta.capo, tuning: imported.meta.tuning } };
}

