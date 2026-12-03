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
  /** For posting: notes as written. Otherwise each note starts with "Note:" so it reads back as a note. */ forPosting?: boolean }

/** The song as chords-over-lyrics text (Ultimate Guitar style). With transpose/simplify, chords are shown as played. */
export function toUG(sheet: BarSheet, ts: TimeSignature, o: UgOptions = {}): string {
  const bpb = beatsPerBar(ts);
  const name = (c: string) => (o.transpose || o.simplify ? displayChord(c, o.transpose ?? 0, !!o.simplify) : c);
  const out: string[] = [];
  if (o.title) out.push(`${o.title}${o.artist ? ` - ${o.artist}` : ''}`, '');
  if (o.capo) out.push(`Capo: ${ordinal(o.capo)} fret`);
  if (o.tuning && o.tuning !== 'E A D G B E') out.push(`Tuning: ${o.tuning}`);
  if (out.length) out.push('');
  for (const s of sheet.sections) {
    if (s.name) out.push(`[${s.name}${s.repeat && s.repeat > 1 ? ` x${s.repeat}` : ''}]`);
    for (const r of s.rows) {
      for (const n of r.notesBefore ?? []) out.push(o.forPosting || /^note\s*:/i.test(n) ? n : `Note: ${n}`);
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
      if (cl) out.push(cl + rep);
      out.push(ll || (cl ? '' : ' '));
      if (!cl && rep) out[out.length - 1] += rep;
    }
    out.push('');
  }
  for (const n of sheet.notesAfter) out.push(o.forPosting || /^note\s*:/i.test(n) ? n : `Note: ${n}`);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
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

