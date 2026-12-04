// Listening, step 2: which chord sounds on each beat of a recording, lined up with the song's written chords, and
// what that says about the bars: a chord held a bar longer than written, a bar too many, a chord that comes on
// beat 3, a 2-beat bar. The result is a list of suggested fixes for the rhythm editor; nothing changes until you
// accept them.
//
// 1. Chroma per beat: how strongly each of the 12 pitch classes sounds between one beat and the next.
// 2. Expected chords: the song's chord changes in playing order (repeats expanded), in beats.
// 3. Alignment: dynamic programming that places every written chord on the heard beats; lengths may differ from
//    the written ones at a cost, so only clear evidence moves a chord change. The key may differ (capo, a recording
//    in another key): every transposition is tried.
// 4. Each moved chord change becomes a fix at its place in the sheet. A place played several times (repeats) only
//    gets a fix when every time agrees.
import { barBeats, type BarSheet } from './bars';
import { chordPitchClasses } from './chords';
import type { BarTimeline } from './playback';
import { addBar, removeBar, setBarBeats, setChordBeat, type Addr } from './rhythmOps';
import { fft } from './tempo';

// ---------------------------------------------------------------- chroma
const N = 4096; const HOP = 1024;

/** Pitch-class strength per beat interval ([beats[j], beats[j+1])), unit length; silent beats are all zero. */
export function beatChroma(x: Float32Array, sr: number, beats: number[]): Float64Array[] {
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1);
  const win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const cos = new Float64Array(N / 2); const sin = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
  // Each bin's pitch class (bins near a semitone centre only), 70–1700 Hz.
  const pcOf = new Int8Array(N / 2).fill(-1);
  for (let b = 1; b < N / 2; b++) {
    const f = (b * sr) / N; if (f < 70 || f > 1700) continue;
    const m = 69 + 12 * Math.log2(f / 440); const r = Math.round(m);
    if (Math.abs(m - r) < 0.4) pcOf[b] = ((r % 12) + 12) % 12;
  }
  const re = new Float64Array(N); const im = new Float64Array(N);
  const chroma: Float64Array[] = []; const loud: number[] = [];
  for (let f = 0; f < frames; f++) {
    const o = f * HOP; let e = 0;
    for (let i = 0; i < N; i++) { const v = x[o + i]; e += v * v; re[i] = v * win[i]; im[i] = 0; }
    fft(re, im, cos, sin);
    const c = new Float64Array(12);
    for (let b = 1; b < N / 2; b++) if (pcOf[b] >= 0) c[pcOf[b]] += Math.sqrt(Math.hypot(re[b], im[b]));
    chroma.push(c); loud.push(Math.sqrt(e / N));
  }
  const maxLoud = Math.max(1e-9, ...loud);
  const centre = (f: number) => (f * HOP + N / 2) / sr;
  const out: Float64Array[] = [];
  for (let j = 0; j < beats.length; j++) {
    const a = beats[j]; const b = beats[j + 1] ?? a + (beats[j] - (beats[j - 1] ?? a - 0.5));
    const acc = new Float64Array(12); let n = 0; let l = 0;
    const f0 = Math.max(0, Math.floor((a * sr - N / 2) / HOP)); const f1 = Math.min(frames - 1, Math.ceil((b * sr - N / 2) / HOP));
    // Frames whose window ends before the next strum (and starts not long before this one); else any centred here.
    const half = N / 2 / sr;
    const clean = (t: number) => t >= a + 0.6 * half && t <= b - half;
    const anyClean = (() => { for (let f = f0; f <= f1; f++) if (clean(centre(f))) return true; return false; })();
    for (let f = f0; f <= f1; f++) {
      const t = centre(f);
      if (anyClean ? !clean(t) : t < a || t >= b) continue;
      for (let k = 0; k < 12; k++) acc[k] += chroma[f][k]; l += loud[f]; n++;
    }
    const norm = Math.hypot(...acc);
    out.push(!n || l / n < maxLoud * 0.04 || !norm ? new Float64Array(12) : acc.map(v => v / norm));
  }
  return out;
}

/** Unit-length chord template (root a little stronger), sounding `shift` semitones above the written chord. */
function template(name: string, shift: number): Float64Array | null {
  const p = chordPitchClasses(name); if (!p) return null;
  const t = new Float64Array(12);
  for (const pc of p.pcs) t[(pc + shift + 12) % 12] = 1;
  t[(p.root + shift + 12) % 12] = 1.3;
  if (p.bass !== p.root) t[(p.bass + shift + 12) % 12] += 0.5;
  const n = Math.hypot(...t); return t.map(v => v / n);
}
const dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < 12; i++) s += a[i] * b[i]; return s; };

// ---------------------------------------------------------------- expected chords
/** Where a written chord sits: display row, bar, and its index in the bar's chords. */
export interface ChordSrc { rowIndex: number; bar: number; chord: number }
export interface Expected { name: string; start: number; beats: number; src: ChordSrc | null }

/** The song's chord changes in playing order (same chord twice in a row = one), on whole beats. */
export function expectedChords(tl: BarTimeline): Expected[] {
  const raw: { beat: number; name: string; src: ChordSrc | null }[] = [];
  for (const g of tl.groups) {
    const row = tl.rows[g.rowIndex].ref;
    if (row.pickup) row.pickup.chords.forEach(c => raw.push({ beat: g.start - row.pickup!.beats + c.beat, name: c.name, src: null }));
    for (let v = g.first; v <= g.last; v++) {
      const vis = tl.visits[v]; const bar = row.bars[vis.bar];
      bar.chords.forEach((c, ci) => raw.push({ beat: vis.startBeat + Math.min(c.beat, vis.beats - 1e-6), name: c.name, src: { rowIndex: g.rowIndex, bar: vis.bar, chord: ci } }));
    }
  }
  raw.sort((a, b) => a.beat - b.beat);
  const out: Expected[] = [];
  for (const r of raw) {
    const start = Math.round(r.beat);
    const last = out[out.length - 1];
    if (last && last.name === r.name) continue; // still the same chord
    if (last && start <= last.start) { out[out.length - 1] = { name: r.name, start: last.start, beats: 0, src: r.src }; continue; } // a passing chord shorter than a beat: keep the later one
    if (!template(r.name, 0)) continue; // not a chord we can hear (N.C., odd names)
    out.push({ name: r.name, start, beats: 0, src: r.src });
  }
  out.forEach((e, i) => { e.beats = (out[i + 1]?.start ?? Math.round(tl.total)) - e.start; });
  return out.filter(e => e.beats > 0);
}

// ---------------------------------------------------------------- alignment
export interface Aligned { start: number; beats: number; sim: number } // in heard beats
export interface Alignment { shift: number; events: Aligned[]; heardFrom: number; heardTo: number; matched: number; score: number }

const UNUSED = 0.45; // score of a heard beat outside the song (count-in, talking, the end)
const STRETCH = 0.12; // cost per beat a chord is longer or shorter than written

/** Place every expected chord on the heard beats (or stop early, if the recording stops). */
function alignWith(exp: Expected[], chroma: Float64Array[], shift: number): Alignment {
  const K = exp.length; const J = chroma.length;
  const tpl = exp.map(e => template(e.name, shift)!);
  const sim: Float64Array[] = tpl.map(t => { const s = new Float64Array(J); for (let j = 0; j < J; j++) s[j] = dot(t, chroma[j]); return s; });
  const cum = sim.map(s => { const c = new Float64Array(J + 1); for (let j = 0; j < J; j++) c[j + 1] = c[j] + s[j]; return c; });
  // best[k][j]: best score with events 0..k-1 placed and event k starting at heard beat j.
  const NEG = -1e18;
  const best: Float64Array[] = Array.from({ length: K + 1 }, () => new Float64Array(J + 1).fill(NEG));
  const back: Int32Array[] = Array.from({ length: K + 1 }, () => new Int32Array(J + 1).fill(-1));
  for (let j = 0; j <= J; j++) best[0][j] = UNUSED * j; // the song may start anywhere
  for (let k = 0; k < K; k++) {
    const d = exp[k].beats; const hMax = Math.max(2, Math.round(d * 2 + 8));
    for (let j = 0; j < J; j++) {
      const b0 = best[k][j]; if (b0 === NEG) continue;
      for (let h = 1; h <= hMax && j + h <= J; h++) {
        const s = b0 + cum[k][j + h] - cum[k][j] - STRETCH * Math.abs(h - d);
        if (s > best[k + 1][j + h]) { best[k + 1][j + h] = s; back[k + 1][j + h] = j; }
      }
    }
  }
  // End: all events placed (rest of the recording unused), or the recording stopped part way.
  let endK = 0; let endJ = 0; let top = NEG;
  for (let k = 1; k <= K; k++) for (let j = 1; j <= J; j++) {
    if (best[k][j] === NEG) continue;
    const s = best[k][j] + UNUSED * (J - j) - (k < K ? 0.6 * (K - k) : 0); // stopping early costs a little per chord left
    if (s > top) { top = s; endK = k; endJ = j; }
  }
  const events: Aligned[] = [];
  for (let k = endK, j = endJ; k > 0; k--) { const from = back[k][j]; events.unshift({ start: from, beats: j - from, sim: (cum[k - 1][j] - cum[k - 1][from]) / (j - from) }); j = from; }
  // How often the expected chord was the strongest of the song's chords on its beats.
  const names = [...new Set(exp.map(e => e.name))]; const all = names.map(n => template(n, shift)!);
  let hit = 0; let total = 0;
  events.forEach((ev, k) => { for (let j = ev.start; j < ev.start + ev.beats; j++) {
    if (!chroma[j].some(v => v)) continue; total++;
    const mine = dot(tpl[k], chroma[j]); if (all.every(t => dot(t, chroma[j]) <= mine + 1e-9)) hit++;
  } });
  return { shift, events, heardFrom: events[0]?.start ?? 0, heardTo: events.length ? events[events.length - 1].start + events[events.length - 1].beats : 0, matched: total ? hit / total : 0, score: top };
}

/** Try every key (the written chords as heard with a capo or in another key) and keep the best alignment. */
export function alignChords(exp: Expected[], chroma: Float64Array[], shifts?: number[]): Alignment | null {
  if (exp.length < 2 || chroma.length < 8) return null;
  // Rank keys by how well the overall sound matches the song's chords, then align the best three properly.
  const total = new Float64Array(12); for (const c of chroma) for (let i = 0; i < 12; i++) total[i] += c[i];
  const rank = (shifts ?? Array.from({ length: 12 }, (_, i) => i)).map(s => {
    const t = new Float64Array(12); for (const e of exp) { const tp = template(e.name, s)!; for (let i = 0; i < 12; i++) t[i] += tp[i] * e.beats; }
    return { s, v: dot(t, total) / (Math.hypot(...t) || 1) };
  }).sort((a, b) => b.v - a.v).slice(0, 3);
  return rank.map(r => alignWith(exp, chroma, r.s)).reduce((a, b) => (b.score > a.score ? b : a));
}

// ---------------------------------------------------------------- fixes
export type FixKind = 'add-bar' | 'remove-bar' | 'move-chord' | 'bar-length' | 'check';
export interface Fix {
  id: string; kind: FixKind; rowIndex: number; text: string;
  /** How many times this place was played, and how many of those agree. */
  times: number; agree: number;
  /** The change, applied to the sheet (several fixes go through applyFixes). */
  op?: { a: Addr; bar: number; kind: 'add-before' | 'add-after' | 'remove' | 'beat' | 'length'; chord?: number; value?: number };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Fixes from an alignment: every chord change heard at another beat than written, where the evidence is clear. */
export function suggestFixes(sheet: BarSheet, tl: BarTimeline, exp: Expected[], al: Alignment, chroma: Float64Array[]): Fix[] {
  const bpb = tl.bpb;
  const tplShift = (name: string) => template(name, al.shift)!;
  type Cand = { key: string; rowIndex: number; delta: number; make: () => Omit<Fix, 'id' | 'times' | 'agree'> };
  const byKey = new Map<string, Cand[]>();
  // Every place a chord change is written (counting all its plays), to know how often each place was heard.
  const plays = new Map<string, number>();
  for (let k = 1; k < al.events.length; k++) { const s = exp[k].src; if (s) { const key = `${s.rowIndex}:${s.bar}:${s.chord}`; plays.set(key, (plays.get(key) ?? 0) + 1); } }

  let compensated = false; // the previous change moved within its bar: this one's length change is its echo
  for (let k = 0; k + 1 < al.events.length; k++) {
    const e = exp[k]; const n = exp[k + 1]; const ev = al.events[k];
    let delta = ev.beats - e.beats; // + = the next chord came later than written
    if (compensated) { compensated = false; delta = 0; }
    const src = n.src; if (!src) continue;
    const key = `${src.rowIndex}:${src.bar}:${src.chord}`;
    const list = byKey.get(key) ?? []; byKey.set(key, list);
    if (delta === 0) { list.push({ key, rowIndex: src.rowIndex, delta: 0, make: () => ({ kind: 'check', rowIndex: src.rowIndex, text: '' }) }); continue; }
    // Clear evidence: the beats in dispute sound more like the chord the alignment gave them.
    const changeHeard = al.events[k + 1].start; const changeWritten = ev.start + e.beats;
    const [lo, hi] = changeHeard < changeWritten ? [changeHeard, changeWritten] : [changeWritten, changeHeard];
    let gain = 0;
    for (let j = lo; j < hi && j < chroma.length; j++) {
      const a = dot(tplShift(e.name), chroma[j]); const b = dot(tplShift(n.name), chroma[j]);
      gain += changeHeard > changeWritten ? a - b : b - a;
    }
    if (gain < 0.08 * Math.abs(delta) || ev.sim < 0.55) continue;
    const row = tl.rows[src.rowIndex]; const a: Addr = { s: row.section, r: row.row };
    const bar = row.ref.bars[src.bar]; const chord = bar.chords[src.chord];
    const beats = barBeats(bar, bpb);
    // A whole number of bars: hold the chord before longer (an empty bar before the change), or drop an empty bar.
    if (delta % bpb === 0) {
      const nb = Math.abs(delta / bpb);
      if (delta > 0) {
        // At the start of a row, the held bar goes at the end of the row before (where the chord is playing).
        const vi = tl.visits.findIndex(v => v.rowIndex === src.rowIndex && v.bar === src.bar && Math.abs(v.startBeat + Math.min(chord.beat, v.beats) - (exp[k + 1].start)) < 0.5);
        const prev = vi > 0 ? tl.visits[vi - 1] : null;
        const op: Fix['op'] = src.bar === 0 && chord.beat === 0 && prev && prev.rowIndex !== src.rowIndex && prev.passes === 1
          ? { a: { s: tl.rows[prev.rowIndex].section, r: tl.rows[prev.rowIndex].row }, bar: prev.bar, kind: 'add-after', value: nb }
          : { a, bar: src.bar, kind: 'add-before', value: nb };
        list.push({ key, rowIndex: src.rowIndex, delta, make: () => ({ kind: 'add-bar', rowIndex: src.rowIndex, text: `Hold ${e.name} ${nb === 1 ? 'one more bar' : `${nb} more bars`} before ${n.name}`, op }) });
      } else {
        // Empty bars (no words, no chords) just before the change, in this row.
        let empties = 0; if (chord.beat === 0) for (let b = src.bar - 1; b >= 0 && empties < nb; b--) { const x = row.ref.bars[b]; if (!x.lyric.trim() && !x.chords.length) empties++; else break; }
        list.push({ key, rowIndex: src.rowIndex, delta, make: () => empties >= nb
          ? { kind: 'remove-bar', rowIndex: src.rowIndex, text: `${n.name} comes ${plural(nb, 'bar')} sooner: drop ${nb === 1 ? 'the held bar' : `${nb} held bars`} of ${e.name}`, op: { a, bar: src.bar - 1, kind: 'remove', value: nb } }
          : { kind: 'check', rowIndex: src.rowIndex, text: `${n.name} came ${plural(nb, 'bar')} sooner than written: check the bars before it` } });
      }
      continue;
    }
    // Within the bar: the chord moves to another beat (the next change is back on time).
    const target = chord.beat + delta;
    const back = al.events[k + 1] && exp[k + 1] ? al.events[k + 1].beats - exp[k + 1].beats : 0;
    if (target >= 0 && target <= beats - 1 && Math.abs(back + delta) < 0.5) {
      compensated = true;
      list.push({ key, rowIndex: src.rowIndex, delta, make: () => ({ kind: 'move-chord', rowIndex: src.rowIndex, text: `${n.name} on beat ${target + 1}, not beat ${chord.beat + 1}`, op: { a, bar: src.bar, kind: 'beat', chord: src.chord, value: target } }) });
      continue;
    }
    // A bar of another length: the bar before the change (when the change is on beat 1).
    if (chord.beat === 0 && src.bar > 0) {
      const prev = row.ref.bars[src.bar - 1]; const len = barBeats(prev, bpb) + delta;
      if (len >= 1 && len <= bpb * 2) { list.push({ key, rowIndex: src.rowIndex, delta, make: () => ({ kind: 'bar-length', rowIndex: src.rowIndex, text: `The bar before ${n.name} has ${plural(len, 'beat')}, not ${barBeats(prev, bpb)}`, op: { a, bar: src.bar - 1, kind: 'length', value: len } }) }); continue; }
    }
    list.push({ key, rowIndex: src.rowIndex, delta, make: () => ({ kind: 'check', rowIndex: src.rowIndex, text: `${n.name} came ${plural(Math.abs(delta), 'beat')} ${delta > 0 ? 'later' : 'sooner'} than written: check it` }) });
  }

  const fixes: Fix[] = [];
  for (const [key, list] of byKey) {
    const changed = list.filter(c => c.delta !== 0); if (!changed.length) continue;
    const times = plays.get(key) ?? list.length;
    const counts = new Map<number, number>(); for (const c of changed) counts.set(c.delta, (counts.get(c.delta) ?? 0) + 1);
    const [delta, agree] = [...counts].sort((x, y) => y[1] - x[1])[0];
    const c = changed.find(x => x.delta === delta)!; const f = c.make();
    if (agree < times) { // played several times, not the same every time: a fix would change them all
      if (agree * 2 <= times) continue; // mostly as written
      fixes.push({ id: key, kind: 'check', rowIndex: c.rowIndex, text: `${f.text.replace(/: .*$/, '')} (${agree} of ${times} times): check it`, times, agree });
      continue;
    }
    fixes.push({ ...f, id: key, times, agree });
  }
  return fixes.sort((x, y) => x.rowIndex - y.rowIndex || x.id.localeCompare(y.id));
}

/** Apply accepted fixes; later bars first, so earlier bar numbers stay right. */
export function applyFixes(sheet: BarSheet, fixes: Fix[], bpb: number): BarSheet {
  const structural = (k: string) => (k === 'beat' || k === 'length' ? 0 : 1); // on the same bar: beats first, then bars
  const ops = fixes.filter(f => f.op).map(f => f.op!)
    .sort((x, y) => x.a.s - y.a.s || x.a.r - y.a.r || y.bar - x.bar || structural(x.kind) - structural(y.kind));
  let sh = sheet;
  for (const o of ops) {
    if (o.kind === 'add-before') for (let i = 0; i < (o.value ?? 1); i++) sh = addBar(sh, o.a, o.bar, 'before');
    else if (o.kind === 'add-after') for (let i = 0; i < (o.value ?? 1); i++) sh = addBar(sh, o.a, o.bar, 'after');
    else if (o.kind === 'remove') for (let i = 0; i < (o.value ?? 1); i++) sh = removeBar(sh, o.a, o.bar - i, bpb);
    else if (o.kind === 'beat') sh = setChordBeat(sh, o.a, o.bar, o.chord!, o.value!, bpb);
    else if (o.kind === 'length') sh = setBarBeats(sh, o.a, o.bar, o.value!, bpb);
  }
  return sh;
}
