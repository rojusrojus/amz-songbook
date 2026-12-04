// Listening, step 3: the words heard (from the speech model, with times) lined up with the song's words, and which
// bar each was really sung in. Where words sit in the wrong bar, a fix moves them across the bar line (or into the
// pickup before the row), so the karaoke fill and the scrolling follow the singing.
//
// 1. Time → song beat: through the heard beats (step 1) and the chord alignment (step 2), so a chord held longer
//    than written does not drag the words with it.
// 2. Words: the written words in playing order (repeats expanded, asides in brackets left out) against the heard
//    ones: sequence alignment on spelling similarity, and only where the times are plausible.
// 3. Per row (each time it is played): where every bar's words should start, from the matched words; a fix only
//    where the words around the bar line were heard, and every play of the row agrees.
import { asideMask, type BarSheet } from './bars';
import type { HeardWord } from './api';
import type { Alignment, Expected } from './chordAlign';
import type { BarTimeline } from './playback';
import { setPickupBeats, shiftLyricStart, type Addr } from './rhythmOps';

export const normWord = (w: string) => w.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');

// ---------------------------------------------------------------- time → song beat
/** Song beat (written timeline) of a time in the recording. */
export function timeToSongBeat(t: number, beats: number[], al: Alignment, exp: Expected[]): number {
  // Heard beat index, fractional.
  let j: number;
  if (t <= beats[0]) j = (t - beats[0]) / ((beats[1] ?? beats[0] + 0.5) - beats[0]);
  else if (t >= beats[beats.length - 1]) { const n = beats.length; j = n - 1 + (t - beats[n - 1]) / (beats[n - 1] - (beats[n - 2] ?? beats[n - 1] - 0.5)); }
  else { let lo = 0; let hi = beats.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; } j = lo + (t - beats[lo]) / (beats[hi] - beats[lo]); }
  const ev = al.events; if (!ev.length) return j;
  if (j < ev[0].start) return exp[0].start + (j - ev[0].start);
  for (let k = 0; k < ev.length; k++) {
    const e = ev[k];
    if (j < e.start + e.beats || k === ev.length - 1) {
      if (j >= e.start + e.beats) return exp[k].start + exp[k].beats + (j - e.start - e.beats);
      return exp[k].start + ((j - e.start) * exp[k].beats) / e.beats;
    }
  }
  return j;
}

// ---------------------------------------------------------------- written words
export interface WrittenWord {
  text: string; norm: string;
  play: number; // index into the list of row plays (one per time a row's pass is played)
  bar: number; // -1 = pickup
  index: number; // word number within the row play
}
export interface RowPlay { rowIndex: number; pass: number; barStarts: number[]; barEnds: number[]; pickupStart: number | null; words: WrittenWord[] }

const words = (text: string) => { const mask = asideMask(text); const out: string[] = []; for (const m of text.matchAll(/\S+/g)) { if (mask[m.index!]) continue; out.push(m[0]); } return out; };

/** Every play of every row (passes separately), with its bars' times and its words. */
export function rowPlays(tl: BarTimeline): RowPlay[] {
  const plays: RowPlay[] = [];
  for (const g of tl.groups) {
    const row = tl.rows[g.rowIndex].ref;
    const passes = new Map<number, RowPlay>();
    for (let v = g.first; v <= g.last; v++) {
      const vis = tl.visits[v];
      let p = passes.get(vis.pass);
      if (!p) { p = { rowIndex: g.rowIndex, pass: vis.pass, barStarts: [], barEnds: [], pickupStart: null, words: [] }; passes.set(vis.pass, p); plays.push(p); }
      p.barStarts[vis.bar] = vis.startBeat; p.barEnds[vis.bar] = vis.startBeat + vis.beats;
    }
    for (const p of passes.values()) {
      const idx = plays.indexOf(p);
      if (p.pass === 0 && row.pickup?.text.trim()) { p.pickupStart = p.barStarts[0] - row.pickup.beats; for (const w of words(row.pickup.text)) p.words.push({ text: w, norm: normWord(w), play: idx, bar: -1, index: p.words.length }); }
      row.bars.forEach((b, bi) => { for (const w of words(b.lyric)) p.words.push({ text: w, norm: normWord(w), play: idx, bar: bi, index: p.words.length }); });
      p.words = p.words.filter(w => w.norm);
      p.words.forEach((w, i) => { w.index = i; });
    }
  }
  return plays;
}

// ---------------------------------------------------------------- matching
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const m = a.length; const n = b.length; let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return 1 - prev[n] / Math.max(m, n);
}

export interface Matched { w: WrittenWord; heard: HeardWord; beat: number }

/** Line up written and heard words (in order); a pair counts only if spelled alike and heard near its row. */
export function matchWords(plays: RowPlay[], heard: HeardWord[], beatOf: (t: number) => number, bpb: number): Matched[] {
  const W = plays.flatMap(p => p.words); const H = heard.map(h => ({ h, norm: normWord(h.text), beat: beatOf(h.start) }));
  const near = (w: WrittenWord, beat: number) => {
    const p = plays[w.play]; const from = p.pickupStart ?? p.barStarts[0]; const to = p.barEnds[p.barEnds.length - 1];
    return beat >= from - 2 * bpb && beat <= to + 2 * bpb;
  };
  const GAP = -0.6;
  const n = W.length; const m = H.length;
  const score: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move: Uint8Array[] = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 1 diag, 2 up (skip written), 3 left (skip heard)
  for (let i = 1; i <= n; i++) { score[i][0] = i * GAP; move[i][0] = 2; }
  for (let j = 1; j <= m; j++) { score[0][j] = j * GAP; move[0][j] = 3; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const s = near(W[i - 1], H[j - 1].beat) ? similarity(W[i - 1].norm, H[j - 1].norm) : 0;
    const d = score[i - 1][j - 1] + (s >= 0.6 ? 2 * s : -1);
    const u = score[i - 1][j] + GAP; const l = score[i][j - 1] + GAP;
    if (d >= u && d >= l) { score[i][j] = d; move[i][j] = 1; } else if (u >= l) { score[i][j] = u; move[i][j] = 2; } else { score[i][j] = l; move[i][j] = 3; }
  }
  const out: Matched[] = [];
  for (let i = n, j = m; i > 0 || j > 0;) {
    const mv = move[i][j];
    if (mv === 1) {
      const s = near(W[i - 1], H[j - 1].beat) ? similarity(W[i - 1].norm, H[j - 1].norm) : 0;
      if (s >= 0.6) out.push({ w: W[i - 1], heard: H[j - 1].h, beat: H[j - 1].beat });
      i--; j--;
    } else if (mv === 2) i--; else j--;
  }
  return out.reverse();
}

// ---------------------------------------------------------------- fixes
export interface WordFix {
  id: string; kind: 'words' | 'check'; rowIndex: number; text: string; times: number; agree: number;
  /** Bar lines to move, in order: shiftLyricStart(bar, dir), then the pickup's beats. */
  ops?: { a: Addr; steps: { bar: number; dir: 1 | -1 }[]; pickupBeats?: number };
}

const SING_AHEAD = 0.3; // a word sung up to this much of a beat before a bar line belongs to the bar after it

/** Where each row's bars should start (word numbers), per play, from the matched words. */
function desiredSplits(p: RowPlay, matched: Map<WrittenWord, number>, nBars: number): { cur: number[]; want: (number | null)[] } {
  // Boundaries: k = 0 (pickup | bar 0) … nBars-1 (bar k-1 | bar k). cur[k] = first word of bar k.
  const cur: number[] = []; const want: (number | null)[] = [];
  for (let k = 0; k < nBars; k++) cur[k] = p.words.findIndex(w => w.bar >= k) < 0 ? p.words.length : p.words.findIndex(w => w.bar >= k);
  const barOf = (beat: number) => { const b = beat + SING_AHEAD; if (b < p.barStarts[0]) return -1; let k = 0; for (let i = 0; i < nBars; i++) if (b >= p.barStarts[i]) k = i; return b >= p.barEnds[nBars - 1] ? nBars : k; };
  const heardBar = p.words.map(w => (matched.has(w) ? barOf(matched.get(w)!) : null));
  for (let k = 0; k < nBars; k++) {
    // Best split: fewest heard words on the wrong side; ties keep the written one.
    let best = cur[k]; let bestCost = Infinity;
    for (let s = 0; s <= p.words.length; s++) {
      let cost = 0; for (let i = 0; i < p.words.length; i++) { const h = heardBar[i]; if (h === null) continue; if (i < s && h >= k) cost++; if (i >= s && h < k) cost++; }
      if (cost < bestCost || (cost === bestCost && Math.abs(s - cur[k]) < Math.abs(best - cur[k]))) { best = s; bestCost = cost; }
    }
    // Clear evidence only: every word that changes bars was heard, and so were its neighbours across the line.
    const [lo, hi] = best < cur[k] ? [best, cur[k]] : [cur[k], best];
    const heardAll = (() => { for (let i = Math.max(0, lo - 1); i <= Math.min(p.words.length - 1, hi); i++) if (heardBar[i] === null) return false; return true; })();
    want[k] = heardAll ? best : null; // null: not heard clearly enough to say
  }
  return { cur, want };
}

/** Suggest moving words across bar lines, where they were sung in another bar than written. */
export function suggestWordFixes(sheet: BarSheet, tl: BarTimeline, plays: RowPlay[], matched: Matched[]): WordFix[] {
  const byWord = new Map(matched.map(m => [m.w, m.beat] as const));
  const byRow = new Map<number, RowPlay[]>(); for (const p of plays) { const l = byRow.get(p.rowIndex) ?? []; l.push(p); byRow.set(p.rowIndex, l); }
  const fixes: WordFix[] = [];
  for (const [rowIndex, ps] of byRow) {
    const rr = tl.rows[rowIndex]; const row = rr.ref; const n = row.bars.length;
    const per = ps.map(p => desiredSplits(p, byWord, n));
    const cur = per[0].cur; const target = [...cur]; const notes: string[] = []; let agreeAll = true; let changed = false; let agree = ps.length;
    for (let k = 0; k < n; k++) {
      // Each play that was heard clearly here votes for where bar k's words start.
      const votes = per.map(x => x.want[k]).filter((v): v is number => v !== null);
      if (!votes.length || votes.every(v => v === cur[k])) continue;
      if (!votes.every(v => v === votes[0])) { agreeAll = false; notes.push(k === 0 ? 'the row start' : `bar line ${k}|${k + 1}`); continue; }
      target[k] = votes[0]; changed = true; agree = Math.min(agree, votes.length);
    }
    // Bar starts must stay in order.
    for (let k = 1; k < n; k++) if (target[k] < target[k - 1]) target[k] = target[k - 1];
    const id = `w${rowIndex}`;
    if (!changed) { if (!agreeAll) fixes.push({ id, kind: 'check', rowIndex, text: `The words around ${notes.join(', ')} were sung differently each time: check them`, times: ps.length, agree: 0 }); continue; }
    // The moves, one word at a time, in an order that is always possible.
    const steps: { bar: number; dir: 1 | -1 }[] = []; const s = [...cur]; const total = ps[0].words.length;
    for (let guard = 0; guard < 500; guard++) {
      let moved = false;
      for (let k = 0; k < n; k++) {
        const next = k + 1 < n ? s[k + 1] : total; const prev = k > 0 ? s[k - 1] : 0;
        if (target[k] > s[k] && s[k] < next) { s[k]++; steps.push({ bar: k, dir: 1 }); moved = true; }
        else if (target[k] < s[k] && s[k] > prev) { s[k]--; steps.push({ bar: k, dir: -1 }); moved = true; }
      }
      if (!moved) break;
    }
    // Text: which words move where.
    const w = ps[0].words; const parts: string[] = [];
    for (let k = 0; k < n; k++) {
      if (target[k] === cur[k]) continue;
      const moving = (target[k] > cur[k] ? w.slice(cur[k], target[k]) : w.slice(target[k], cur[k])).map(x => x.text).join(' ');
      const into = target[k] > cur[k] ? (k === 0 ? 'the pickup before the row' : `bar ${k}`) : `bar ${k + 1}`;
      parts.push(`“${moving}” → ${into}`);
    }
    // A pickup: as many beats as the first pickup word was sung before the row.
    let pickupBeats: number | undefined;
    if (target[0] > 0) {
      const p = ps[0]; const first = byWord.get(w[0]);
      if (first !== undefined) pickupBeats = Math.max(1, Math.min(tl.bpb, Math.ceil(p.barStarts[0] - first - 0.25)));
    }
    const a: Addr = { s: rr.section, r: rr.row };
    const fix: WordFix = { id, kind: 'words', rowIndex, text: `Sung in other bars: ${parts.join(', ')}`, times: ps.length, agree: agree || ps.length, ops: { a, steps, pickupBeats } };
    // Only offer what can be done: a word carrying a chord does not move (the chord says where it is).
    const tried = applyWordFixes(sheet, [fix]);
    const after = tried.sections[rr.section].rows[rr.row];
    const ok = JSON.stringify(after.bars.map(b => words(b.lyric).filter(x => normWord(x)).length)) === JSON.stringify(Array.from({ length: n }, (_, k) => (k + 1 < n ? target[k + 1] : total) - target[k]));
    fixes.push(ok ? fix : { id, kind: 'check', rowIndex, text: `${fix.text.replace('Sung in other bars: ', 'Sung in other bars, but a chord sits on a word that would move: ')}. Check it in the rhythm editor`, times: ps.length, agree: 0 });
  }
  return fixes.sort((x, y) => x.rowIndex - y.rowIndex);
}

/** Apply accepted word fixes (each in its own row, so order does not matter). */
export function applyWordFixes(sheet: BarSheet, fixes: WordFix[]): BarSheet {
  let sh = sheet;
  for (const f of fixes) {
    if (!f.ops) continue;
    for (const st of f.ops.steps) sh = shiftLyricStart(sh, f.ops.a, st.bar, st.dir);
    if (f.ops.pickupBeats) sh = setPickupBeats(sh, f.ops.a, f.ops.pickupBeats);
  }
  return sh;
}
