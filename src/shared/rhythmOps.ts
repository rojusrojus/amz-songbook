// Rhythm editor operations. Each takes a sheet and returns a new one (the old one is untouched), so undo/redo is a stack.
import { assignRowIds, barBeats, parseRowLine, spreadBeat, type Bar, type BarSheet, type Row } from './bars';

export interface Addr { s: number; r: number } // section, row
const clone = (sh: BarSheet): BarSheet => structuredClone(sh);
const rowOf = (sh: BarSheet, a: Addr): Row => { const r = sh.sections[a.s]?.rows[a.r]; if (!r) throw new Error('No such row'); return r; };
const emptyBar = (): Bar => ({ lyric: '', chords: [] });
const done = (sh: BarSheet) => { assignRowIds(sh.sections); return sh; };

export function addBar(sheet: BarSheet, a: Addr, bar: number, where: 'before' | 'after'): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  r.bars.splice(where === 'before' ? bar : bar + 1, 0, emptyBar());
  return done(sh);
}

/** Remove a bar; its words and chords move to the bar before (or after, for the first bar), so nothing is lost. */
export function removeBar(sheet: BarSheet, a: Addr, bar: number, bpb: number): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  if (r.bars.length <= 1) return sheet;
  const [gone] = r.bars.splice(bar, 1);
  if (gone.lyric || gone.chords.length) {
    const into = r.bars[Math.max(0, bar - 1)];
    const before = bar > 0;
    if (before) {
      const off = into.lyric.length;
      into.lyric += gone.lyric;
      const last = Math.max(-1, ...into.chords.map(c => c.beat));
      for (const c of gone.chords) into.chords.push({ name: c.name, at: off + c.at, beat: Math.min(barBeats(into, bpb) - 1, Math.max(last + 1, c.beat)) });
    } else {
      into.chords = into.chords.map(c => ({ ...c, at: c.at + gone.lyric.length }));
      into.lyric = gone.lyric + into.lyric;
      into.chords.unshift(...gone.chords);
    }
  }
  return done(sh);
}

export function splitRow(sheet: BarSheet, a: Addr, atBar: number): BarSheet {
  const sh = clone(sheet); const sec = sh.sections[a.s]; const r = rowOf(sh, a);
  if (atBar <= 0 || atBar >= r.bars.length) return sheet;
  const tail: Row = { id: '', bars: r.bars.splice(atBar) };
  sec.rows.splice(a.r + 1, 0, tail);
  return done(sh);
}

export function joinWithNext(sheet: BarSheet, a: Addr): BarSheet {
  const sh = clone(sheet); const sec = sh.sections[a.s];
  const r = rowOf(sh, a); const n = sec.rows[a.r + 1];
  if (!n) return sheet;
  r.bars.push(...n.bars);
  if (n.pickup) { const last = r.bars[r.bars.length - n.bars.length - 1]; if (last) last.lyric += n.pickup.text; }
  sec.rows.splice(a.r + 1, 1);
  return done(sh);
}

/** Insert an instrumental row (chords only) after a row, prefilled with the chords of a section (its bars without words). */
export function insertInstrumental(sheet: BarSheet, a: Addr, fromSection: number | null, bars = 4): BarSheet {
  const sh = clone(sheet); const sec = sh.sections[a.s];
  const src = fromSection === null ? null : sheet.sections[fromSection];
  const newBars: Bar[] = src
    ? src.rows.flatMap(r => r.bars.map(b => ({ ...(b.beats ? { beats: b.beats } : {}), lyric: '', chords: b.chords.map(c => ({ name: c.name, beat: c.beat, at: 0 })) })))
    : Array.from({ length: bars }, emptyBar);
  sec.rows.splice(a.r + 1, 0, { id: '', bars: newBars.length ? newBars : [emptyBar()] });
  return done(sh);
}

/** Where a chord should sit in a bar's words for a beat: the word start nearest to that share of the bar. */
export function charForBeat(bar: Bar, beat: number, beats: number): number {
  if (!bar.lyric) return 0;
  const want = (beat / beats) * bar.lyric.length;
  const starts = [0, ...[...bar.lyric.matchAll(/\s(\S)/g)].map(m => m.index! + 1)];
  return starts.reduce((best, s) => (Math.abs(s - want) < Math.abs(best - want) ? s : best), 0);
}

/** Move a chord to another beat (and bar) of the same row. */
export function moveChord(sheet: BarSheet, a: Addr, from: { bar: number; chord: number }, to: { bar: number; beat: number }, bpb: number): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  const src = r.bars[from.bar]; const dst = r.bars[to.bar];
  if (!src?.chords[from.chord] || !dst) return sheet;
  const [c] = src.chords.splice(from.chord, 1);
  const beats = barBeats(dst, bpb);
  const beat = Math.max(0, Math.min(beats - 0.5, to.beat));
  dst.chords = dst.chords.filter(x => Math.abs(x.beat - beat) > 1e-6); // one chord per beat
  dst.chords.push({ name: c.name, beat, at: charForBeat(dst, beat, beats) });
  dst.chords.sort((x, y) => x.beat - y.beat);
  return done(sh);
}

export function addChord(sheet: BarSheet, a: Addr, bar: number, beat: number, name: string, bpb: number): BarSheet {
  const sh = clone(sheet); const b = rowOf(sh, a).bars[bar];
  if (!b) return sheet;
  b.chords = b.chords.filter(x => Math.abs(x.beat - beat) > 1e-6);
  b.chords.push({ name, beat, at: charForBeat(b, beat, barBeats(b, bpb)) });
  b.chords.sort((x, y) => x.beat - y.beat);
  return done(sh);
}

export function removeChord(sheet: BarSheet, a: Addr, bar: number, chord: number): BarSheet {
  const sh = clone(sheet); const b = rowOf(sh, a).bars[bar];
  if (!b?.chords[chord]) return sheet;
  b.chords.splice(chord, 1);
  return done(sh);
}

/**
 * Move the start of a bar's words: +1 moves the first word of bar `bar` back into the bar before (the words
 * start earlier); −1 moves the last word of the bar before into this bar (the words start later).
 * Bar 0 trades words with the pickup.
 */
export function shiftLyricStart(sheet: BarSheet, a: Addr, bar: number, dir: 1 | -1): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  const cur = r.bars[bar]; if (!cur) return sheet;
  const prevText = () => (bar === 0 ? r.pickup?.text ?? '' : r.bars[bar - 1].lyric);
  const setPrev = (t: string) => {
    if (bar === 0) { if (t.trim()) r.pickup = { text: t, beats: r.pickup?.beats ?? 1, chords: r.pickup?.chords ?? [] }; else delete r.pickup; }
    else r.bars[bar - 1].lyric = t;
  };
  if (dir === 1) {
    const m = /^\s*\S+\s*/.exec(cur.lyric); if (!m) return sheet;
    const w = m[0].length;
    if (cur.chords.some(c => c.at > 0 && c.at < w)) return sheet; // a chord inside the word: move the chord first
    setPrev(prevText() + m[0]);
    cur.lyric = cur.lyric.slice(w);
    cur.chords = cur.chords.map(c => ({ ...c, at: Math.max(0, c.at - w) }));
  } else {
    const p = prevText(); const m = /\S+\s*$/.exec(p); if (!m) return sheet;
    if (bar > 0 && r.bars[bar - 1].chords.some(c => c.at >= m.index && c.at > 0)) return sheet; // the word carries a chord
    setPrev(p.slice(0, m.index));
    cur.lyric = m[0] + cur.lyric;
    cur.chords = cur.chords.map(c => ({ ...c, at: c.at === 0 && c.beat === 0 ? 0 : c.at + m[0].length }));
  }
  if (!cur.lyric.trim()) cur.lyric = '';
  return done(sh);
}

export function setPickupBeats(sheet: BarSheet, a: Addr, beats: number): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  if (!r.pickup) return sheet;
  r.pickup.beats = Math.max(1, Math.min(8, beats));
  return done(sh);
}

export function setBarBeats(sheet: BarSheet, a: Addr, bar: number, beats: number, bpb: number): BarSheet {
  const sh = clone(sheet); const b = rowOf(sh, a).bars[bar];
  if (!b) return sheet;
  const n = Math.max(1, Math.min(12, beats));
  if (n === bpb) delete b.beats; else b.beats = n;
  b.chords = b.chords.map(c => ({ ...c, beat: Math.min(c.beat, n - 1) }));
  return done(sh);
}

export function setRowRepeat(sheet: BarSheet, a: Addr, n: number): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  if (n > 1) r.repeat = Math.min(16, n); else delete r.repeat;
  return done(sh);
}

export function setSectionRepeat(sheet: BarSheet, s: number, n: number): BarSheet {
  const sh = clone(sheet); const sec = sh.sections[s];
  if (!sec) return sheet;
  if (n > 1) sec.repeat = Math.min(16, n); else delete sec.repeat;
  return done(sh);
}

/** Chords of a bar spread evenly again (after editing by hand). */
export function respread(bar: Bar, beats: number): Bar {
  return { ...bar, chords: bar.chords.map((c, k, all) => ({ ...c, beat: spreadBeat(k, all.length, beats) })) };
}

/** Undo/redo stack. */
export class History<T> {
  private past: T[] = []; private future: T[] = [];
  /** The `merge` key of the last push: typing in one row is one undo step, not one per letter. */
  private lastKey: string | undefined;
  constructor(public present: T, private limit = 200) {}
  /** Add a step. Pushes with the same `merge` key in a row replace each other (one undo step for a run of typing). */
  push(next: T, merge?: string) {
    if (next === this.present) return;
    if (merge === undefined || merge !== this.lastKey || !this.past.length) { this.past.push(this.present); if (this.past.length > this.limit) this.past.shift(); }
    this.present = next; this.future = []; this.lastKey = merge;
  }
  undo(): T { this.lastKey = undefined; const p = this.past.pop(); if (p !== undefined) { this.future.push(this.present); this.present = p; } return this.present; }
  redo(): T { this.lastKey = undefined; const f = this.future.pop(); if (f !== undefined) { this.past.push(this.present); this.present = f; } return this.present; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  reset(p: T) { this.past = []; this.future = []; this.present = p; this.lastKey = undefined; }
}

// ---- editing from a click in the words ----

/** The beat a character of a bar's words falls on, by its share of the bar (snapped to a whole beat). */
export function beatForChar(bar: Bar, at: number, beats: number): number {
  if (!bar.lyric.length) return 0;
  return Math.max(0, Math.min(beats - 1, Math.round((at / bar.lyric.length) * beats)));
}

/** Put a chord on the word at `at` (replacing a chord already there), on `beat` (default: by its place in the bar). */
export function setChordAt(sheet: BarSheet, a: Addr, bar: number, at: number, name: string, bpb: number, beat?: number): BarSheet {
  const sh = clone(sheet); const b = rowOf(sh, a).bars[bar];
  if (!b) return sheet;
  const beats = barBeats(b, bpb);
  const bt = Math.max(0, Math.min(beats - 0.5, beat ?? beatForChar(b, at, beats)));
  b.chords = b.chords.filter(c => c.at !== at && Math.abs(c.beat - bt) > 1e-6);
  b.chords.push({ name, at, beat: bt });
  b.chords.sort((x, y) => x.beat - y.beat || x.at - y.at);
  return done(sh);
}

/** Move a chord to another beat of its bar, keeping it on its word. */
export function setChordBeat(sheet: BarSheet, a: Addr, bar: number, chord: number, beat: number, bpb: number): BarSheet {
  const sh = clone(sheet); const b = rowOf(sh, a).bars[bar];
  const c = b?.chords[chord];
  if (!c) return sheet;
  const beats = barBeats(b, bpb);
  c.beat = Math.max(0, Math.min(beats - 0.5, beat));
  b.chords = b.chords.filter((x, i) => i === chord || Math.abs(x.beat - c.beat) > 1e-6);
  b.chords.sort((x, y) => x.beat - y.beat || x.at - y.at);
  return done(sh);
}

/** Start a new bar at the word at `at`: the words from there (and their chords) move to a new bar after this one. */
export function splitBarAt(sheet: BarSheet, a: Addr, bar: number, at: number, bpb: number): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a); const b = r.bars[bar];
  if (!b || at <= 0 || at >= b.lyric.length) return sheet;
  const moved = b.chords.filter(c => c.at >= at);
  const first = moved.length ? Math.min(...moved.map(c => c.beat)) : 0;
  const next: Bar = {
    lyric: b.lyric.slice(at),
    chords: moved.map(c => ({ name: c.name, at: c.at - at, beat: Math.max(0, c.beat - first) })),
  };
  b.lyric = b.lyric.slice(0, at);
  b.chords = b.chords.filter(c => c.at < at);
  r.bars.splice(bar + 1, 0, next);
  return done(sh);
}

/** Remove the bar line before bar `bar`: its words and chords join the bar before. */
export function mergeWithPrevious(sheet: BarSheet, a: Addr, bar: number, bpb: number): BarSheet {
  if (bar <= 0) return sheet;
  return removeBar(sheet, a, bar, bpb);
}

// ---- whole rows ----

/** Insert a new row before or after a row: its words spread over `bars` bars (2 by default). */
export function insertRow(sheet: BarSheet, a: Addr, where: 'before' | 'after', words = '', bars = 2): BarSheet {
  const sh = clone(sheet); const sec = sh.sections[a.s];
  if (!sec) return sheet;
  const parts = words.trim() ? splitWordsEven(words.trim(), Math.max(1, bars)) : Array(Math.max(1, bars)).fill('');
  const row: Row = { id: '', bars: parts.map(p => ({ lyric: p, chords: [] })) };
  sec.rows.splice(where === 'before' ? a.r : a.r + 1, 0, row);
  return done(sh);
}

function splitWordsEven(text: string, n: number): string[] {
  const words = text.split(/\s+/);
  const per = Math.ceil(words.length / n);
  return Array.from({ length: n }, (_, i) => { const w = words.slice(i * per, (i + 1) * per).join(' '); return w ? `${w} ` : ''; });
}

export function removeRow(sheet: BarSheet, a: Addr): BarSheet {
  const sh = clone(sheet); const sec = sh.sections[a.s];
  if (!sec?.rows[a.r]) return sheet;
  sec.rows.splice(a.r, 1);
  if (!sec.rows.length && !sec.name) sh.sections.splice(a.s, 1);
  return done(sh);
}

/** Replace a row with one typed in bar notation ("| [G]made up | [C]words |"); notes and tab stay. */
export function replaceRow(sheet: BarSheet, a: Addr, text: string, bpb: number): BarSheet {
  // Typed text starts at bar 1 (a leading | is optional here); a pickup is set with the rhythm editor instead.
  // A row that has a pickup is shown as "pickup | bar | bar |": what's before the first | stays its pickup, so
  // editing the row never turns the pickup words into a first bar. Delete them (start with |) to remove it.
  const t = text.trim();
  const old0 = sheet.sections[a.s]?.rows[a.r];
  const keepPickup = !!old0?.pickup && t.includes('|');
  const parsed = parseRowLine(t.startsWith('|') || keepPickup ? t : `| ${t}${t.includes('|') ? '' : ' |'}`, bpb);
  if (!parsed || !parsed.bars.length) return sheet;
  const sh = clone(sheet); const sec = sh.sections[a.s]; const old = sec?.rows[a.r];
  if (!old) return sheet;
  sec.rows[a.r] = { ...parsed, id: '', ...(old.notesBefore ? { notesBefore: old.notesBefore } : {}), ...(old.tab ? { tab: old.tab } : {}) };
  return done(sh);
}

/** Play a row or skip it (shown, no time). `undefined` = the default (tabs without chords are skipped). */
export function setRowPlay(sheet: BarSheet, a: Addr, play: boolean | undefined): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  if (play === undefined) delete r.play; else r.play = play;
  return done(sh);
}

export function setSectionPlay(sheet: BarSheet, s: number, play: boolean): BarSheet {
  const sh = clone(sheet); const sec = sh.sections[s];
  if (!sec) return sheet;
  if (play) delete sec.play; else sec.play = false;
  return done(sh);
}

/** The song begins at this row (one start marker per song: setting it moves it here), or not. */
export function setRowStart(sheet: BarSheet, a: Addr, start: boolean): BarSheet {
  const sh = clone(sheet);
  if (start) for (const s of sh.sections) for (const r of s.rows) delete r.start;
  const r = rowOf(sh, a);
  if (start) r.start = true; else delete r.start;
  return done(sh);
}

/** Playback ends after this row (a stop marker), or not. */
export function setRowStop(sheet: BarSheet, a: Addr, stop: boolean): BarSheet {
  const sh = clone(sheet); const r = rowOf(sh, a);
  if (stop) r.stop = true; else delete r.stop;
  return done(sh);
}
