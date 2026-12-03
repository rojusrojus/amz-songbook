// Learn timing: the player taps at the start of every bar (Space / left pedal) and at the start of every row
// (→ / right pedal). Taps become bar lengths snapped to the beat grid, and a BPM suggestion.
import { barBeats, type Bar, type BarSheet, type Row } from './bars';

export interface Tap { t: number; newRow: boolean } // t in milliseconds

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** BPM from the taps: the median bar length (long gaps and accidental double taps ignored). */
export function suggestBpm(taps: Tap[], bpb: number): number | null {
  const iv: number[] = [];
  for (let i = 1; i < taps.length; i++) iv.push(taps[i].t - taps[i - 1].t);
  const ok = iv.filter(x => x > 250 && x < 8000);
  if (ok.length < 2) return null;
  // The median bar gives a first beat length; then every interval is counted in whole beats and the beat is
  // averaged over all of them, so human jitter evens out and short or long bars still count.
  const beat0 = median(ok) / bpb;
  const beats = ok.reduce((n, x) => n + Math.max(1, Math.round(x / beat0)), 0);
  return Math.round(60000 / (ok.reduce((a, b) => a + b, 0) / beats));
}

/**
 * Bar lengths (in beats) per row from the taps, snapped to whole beats at `bpm`.
 * The last bar ends at `endT` (when learning stopped) unless that is far away; then it is a normal bar.
 */
export function barsFromTaps(taps: Tap[], endT: number | null, bpm: number, bpb: number): number[][] {
  const beatMs = 60000 / bpm;
  const rows: number[][] = [];
  taps.forEach((tap, i) => {
    if (tap.newRow || !rows.length) rows.push([]);
    const next = taps[i + 1]?.t ?? endT;
    const gap = next === null ? null : next - tap.t;
    const beats = gap === null || gap > beatMs * bpb * 2.5 && i === taps.length - 1 ? bpb : Math.max(1, Math.round(gap / beatMs));
    rows[rows.length - 1].push(beats);
  });
  return rows;
}

/**
 * Rebuild a row on new bar lengths. With at least as many bars as before, bar i keeps its chords and words
 * (chord beats scaled to the new length) and the extra bars are held/rest bars. With fewer bars, the
 * content is squeezed in proportionally.
 */
export function rebuildRow(row: Row, lengths: number[], bpb: number): Row {
  const old = row.bars;
  const bars: Bar[] = lengths.map(l => ({ ...(l !== bpb ? { beats: l } : {}), lyric: '', chords: [] }));
  const place = (oldBar: Bar, target: number, beatOf: (oldBeat: number) => number) => {
    const t = bars[target]; const off = t.lyric.length; const beats = lengths[target];
    t.lyric += oldBar.lyric;
    for (const c of oldBar.chords) {
      let beat = Math.max(0, Math.min(beats - 1, Math.round(beatOf(c.beat))));
      while (t.chords.some(x => x.beat === beat) && beat < beats - 1) beat++;
      t.chords.push({ name: c.name, at: off + c.at, beat });
    }
  };
  if (lengths.length >= old.length) old.forEach((b, i) => place(b, i, x => (x * lengths[i]) / barBeats(b, bpb)));
  else {
    const oldTotal = old.reduce((n, b) => n + barBeats(b, bpb), 0);
    const newTotal = lengths.reduce((n, l) => n + l, 0);
    let start = 0;
    old.forEach(b => {
      const from = start; start += barBeats(b, bpb);
      const at = (from / oldTotal) * newTotal;
      let acc = 0; let j = 0;
      while (j < lengths.length - 1 && acc + lengths[j] <= at + 1e-9) { acc += lengths[j]; j++; }
      // each chord keeps its share of the row's time
      place(b, j, x => ((from + x) / oldTotal) * newTotal - acc);
    });
  }
  return { ...row, bars };
}

/** Apply learned bar lengths to the song, row by row in display order from `fromRow`. Repeats stay as they were. */
export function applyLearned(sheet: BarSheet, learned: number[][], bpb: number, fromRow = 0, rowIndices?: number[]): BarSheet {
  const next: BarSheet = structuredClone(sheet);
  // rowIndices: the display rows the learned rows belong to, in order (rows that are not played are passed over).
  const byIndex = new Map<number, number[]>();
  learned.forEach((l, i) => byIndex.set(rowIndices ? rowIndices[i] : fromRow + i, l));
  let k = 0;
  for (const s of next.sections) s.rows = s.rows.map(r => {
    const l = byIndex.get(k++);
    return l?.length ? rebuildRow(r, l, bpb) : r;
  });
  return next;
}
