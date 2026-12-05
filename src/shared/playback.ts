// Playback on bars: where every bar falls in time (repeats expanded), which bar is playing at a beat,
// the chord events, and the karaoke fill per bar. Everything is in beats.
import { asideMask, barBeats, isBeforeStart, isPlayed, type Bar, type BarSheet, type Row } from './bars';
import type { TimeSignature } from './model';
import { beatsPerBar } from './timing';

export interface RowRef { index: number; section: number; row: number; ref: Row }
export interface Visit {
  rowIndex: number; // display row (index into rows)
  bar: number; // bar within the row
  pass: number; passes: number; // row repeat: pass k of n
  startBeat: number; beats: number;
}
export interface Group { rowIndex: number; first: number; last: number; start: number; end: number; stop?: boolean } // one play-through of a row (all its repeat passes)
export interface ChordEvent { beat: number; name: string; section: number; shape?: string } // shape: this chord's own shape key
export interface BarTimeline { bpb: number; rows: RowRef[]; visits: Visit[]; groups: Group[]; events: ChordEvent[]; total: number }

export function buildBarTimeline(sheet: BarSheet, ts: TimeSignature): BarTimeline {
  const bpb = beatsPerBar(ts);
  const rows: RowRef[] = [];
  sheet.sections.forEach((s, si) => s.rows.forEach((r, ri) => rows.push({ index: rows.length, section: si, row: ri, ref: r })));
  const visits: Visit[] = []; const groups: Group[] = []; const events: ChordEvent[] = [];
  let beat = 0; let base = 0;
  sheet.sections.forEach((s, si) => {
    const sectionRows = rows.slice(base, base + s.rows.length); base += s.rows.length;
    for (let sp = 0; sp < Math.max(1, s.repeat ?? 1); sp++) for (const rr of sectionRows) {
      const r = rr.ref; const passes = Math.max(1, r.repeat ?? 1);
      if (!r.bars.length || !isPlayed(r, s) || isBeforeStart(sheet, rr.section, rr.row)) continue; // shown, but playback goes straight past it
      const g: Group = { rowIndex: rr.index, first: visits.length, last: visits.length, start: beat, end: beat };
      if (r.pickup) for (const c of r.pickup.chords) events.push({ beat: beat - r.pickup.beats + c.beat, name: c.name, section: si });
      for (let pass = 0; pass < passes; pass++) r.bars.forEach((bar, bi) => {
        const beats = barBeats(bar, bpb);
        visits.push({ rowIndex: rr.index, bar: bi, pass, passes, startBeat: beat, beats });
        for (const c of [...bar.chords].sort((a, b) => a.beat - b.beat)) events.push({ beat: beat + Math.min(c.beat, beats - 1e-6), name: c.name, section: si, ...(c.shape ? { shape: c.shape } : {}) });
        beat += beats;
      });
      g.last = visits.length - 1; g.end = beat;
      if (r.stop) g.stop = true;
      groups.push(g);
    }
  });
  events.sort((a, b) => a.beat - b.beat);
  return { bpb, rows, visits, groups, events, total: beat };
}

export interface Position {
  visit: number; // index into visits (-1 before the first bar)
  rowIndex: number; bar: number; beatInBar: number; pass: number; passes: number;
  group: number; // index into groups
  groupFrac: number; // 0..1 through the current row's play-through
  nextRowIndex: number | null; // the row played after this one
}

/** Which bar is playing at `beat`: never ahead of the bar whose time it is. */
export function locateBeat(tl: BarTimeline, beat: number): Position {
  const v = tl.visits;
  if (!v.length) return { visit: -1, rowIndex: 0, bar: 0, beatInBar: 0, pass: 0, passes: 1, group: 0, groupFrac: 0, nextRowIndex: null };
  let lo = 0; let hi = v.length - 1;
  if (beat < v[0].startBeat) hi = 0;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (v[mid].startBeat <= beat + 1e-9) lo = mid; else hi = mid - 1; }
  const visit = v[lo];
  let g = 0; while (g < tl.groups.length - 1 && tl.groups[g].last < lo) g++;
  const grp = tl.groups[g];
  return {
    visit: lo, rowIndex: visit.rowIndex, bar: visit.bar, beatInBar: Math.max(0, Math.min(beat - visit.startBeat, visit.beats)),
    pass: visit.pass, passes: visit.passes, group: g,
    groupFrac: Math.max(0, Math.min(1, (beat - grp.start) / (grp.end - grp.start || 1))),
    nextRowIndex: tl.groups[g + 1]?.rowIndex ?? null,
  };
}

/** The chord sounding at `beat` (held through rests) and the next one. */
export function chordsAround(tl: BarTimeline, beat: number): { current?: string; next?: string } {
  const { current, next } = chordEventsAround(tl, beat);
  return { current: current?.name, next: next?.name };
}

/** The chord sounding at `beat` and the next one, with where they are (for their shapes). */
export function chordEventsAround(tl: BarTimeline, beat: number): { current?: ChordEvent; next?: ChordEvent } {
  const e = tl.events;
  let i = -1;
  for (let lo = 0, hi = e.length - 1; lo <= hi;) { const mid = (lo + hi) >> 1; if (e[mid].beat <= beat + 1e-9) { i = mid; lo = mid + 1; } else hi = mid - 1; }
  return { current: e[Math.max(0, i)], next: e[i + 1] };
}

/**
 * How much of a bar's lyric is sung at `beat` beats into the bar (0..1 of its characters).
 * Each chord is an anchor: its syllable is reached exactly on its beat. The last words fill until the bar ends.
 */
export function barFill(bar: Bar, beat: number, beats: number): number {
  // Text in (brackets) is not sung: the fill runs over the sung characters only and passes asides at once.
  const all = bar.lyric.length;
  const aside = asideMask(bar.lyric);
  const sungBefore: number[] = [0];
  for (let i = 0; i < all; i++) sungBefore.push(sungBefore[i] + (aside[i] ? 0 : 1));
  const len = sungBefore[all];
  if (!all || !len) return beat > 0 ? 1 : 0;
  const pts: [number, number][] = [[0, 0]];
  for (const c of [...bar.chords].sort((a, b) => a.beat - b.beat)) {
    const at = Math.max(pts[pts.length - 1][1], Math.min(sungBefore[Math.min(c.at, all)], len));
    const b = Math.max(pts[pts.length - 1][0], Math.min(c.beat, beats));
    pts.push([b, at]);
  }
  pts.push([beats, len]);
  const x = Math.max(0, Math.min(beat, beats));
  let i = 0;
  for (let k = 0; k < pts.length; k++) if (pts[k][0] <= x) i = k; // the last anchor at or before x
  if (i === pts.length - 1) return 1;
  const [b0, c0] = pts[i]; const [b1, c1] = pts[i + 1];
  const sung = c0 + ((x - b0) / (b1 - b0)) * (c1 - c0);
  if (len === all) return sung / all;
  // Back to characters: the fill sits inside the sung character it has reached; a finished character carries on over
  // any aside right after it.
  if (sung <= 0) return 0;
  let count = 0;
  for (let k = 0; k < all; k++) {
    if (aside[k]) continue;
    if (sung - count < 1 - 1e-9) return (k + (sung - count)) / all;
    count++;
    if (count >= sung - 1e-9) { let j = k + 1; while (j < all && aside[j]) j++; return j / all; }
  }
  return 1;
}

/** Fill of every bar of the playing row at a position: sung bars full, the current bar partly, later bars empty. */
export function rowFills(tl: BarTimeline, pos: Position): number[] {
  const row = tl.rows[pos.rowIndex]?.ref;
  if (!row) return [];
  return row.bars.map((b, i) => (i < pos.bar ? 1 : i > pos.bar ? 0 : barFill(b, pos.beatInBar, barBeats(b, tl.bpb))));
}

/** Pickup fill (0..1) of the row about to start: it is sung in the beats just before its first bar. */
export function pickupFill(tl: BarTimeline, rowIndex: number, beat: number): number {
  const row = tl.rows[rowIndex]?.ref;
  if (!row?.pickup) return 0;
  const g = tl.groups.find(x => x.rowIndex === rowIndex && x.end > beat);
  if (!g) return 1;
  const from = g.start - row.pickup.beats;
  return Math.max(0, Math.min(1, (beat - from) / row.pickup.beats));
}

/** First beat of a row's next play-through at or after `beat` (or its first one). */
export function rowStart(tl: BarTimeline, rowIndex: number, beat = -Infinity): number | null {
  const gs = tl.groups.filter(g => g.rowIndex === rowIndex);
  if (!gs.length) return null;
  return (gs.find(g => g.start >= beat - 1e-9) ?? gs[0]).start;
}

/** Where playback started at `from` should end: the end of the first row with a stop marker after `from`, else the song's end. */
export function stopBeat(tl: BarTimeline, from: number): number {
  return tl.groups.find(g => g.stop && g.end > from + 1e-6)?.end ?? tl.total;
}

export interface BarRef { row: number; bar: number } // row: index into tl.rows; bar: index in that row

/**
 * The stretch of time to loop for the bars selected from `a` to `b` (either order, across rows and sections): one
 * continuous run of played bars inside the selection. A repeated row or section gives several runs; the one playing at
 * `nearBeat` wins, else the next one, else the first. Bars that are not played (skipped rows, tabs) are passed over.
 */
export function loopFromBars(tl: BarTimeline, a: BarRef, b: BarRef, nearBeat: number): { from: number; to: number } | null {
  const key = (r: number, bar: number) => r * 10000 + bar;
  const [lo, hi] = [key(a.row, a.bar), key(b.row, b.bar)].sort((x, y) => x - y);
  const runs: { from: number; to: number; first: number; last: number }[] = [];
  let cur: { from: number; to: number; first: number; last: number } | null = null;
  for (const v of tl.visits) {
    const k = key(v.rowIndex, v.bar);
    const inside = k >= lo && k <= hi;
    // A run ends outside the selection, at a gap in time, or where the song goes back (the next pass of a repeat).
    if (cur && (!inside || Math.abs(v.startBeat - cur.to) > 1e-6 || k <= cur.last)) { runs.push(cur); cur = null; }
    if (inside) {
      if (!cur) cur = { from: v.startBeat, to: v.startBeat + v.beats, first: k, last: k };
      else { cur.to = v.startBeat + v.beats; cur.last = k; }
    }
  }
  if (cur) runs.push(cur);
  if (!runs.length) return null;
  // Runs with the whole selection (first to last played bar of it) come first.
  const firstK = Math.min(...runs.map(r => r.first)); const lastK = Math.max(...runs.map(r => r.last));
  const whole = runs.filter(r => r.first === firstK && r.last === lastK);
  const pool = (whole.length ? whole : runs).map(r => ({ from: r.from, to: r.to }));
  return pool.find(r => r.from <= nearBeat + 1e-6 && nearBeat < r.to) ?? pool.find(r => r.from >= nearBeat) ?? pool[0];
}
