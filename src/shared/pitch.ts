// Tuner maths: the pitch of one plucked string (YIN-style), the nearest string of the song's tuning, and a
// rough "is the guitar in tune" reading from the spectrum of whatever is being played (chords included).
import { tuningMidi } from './voicings';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const midiToFreq = (m: number, a4 = 440) => a4 * 2 ** ((m - 69) / 12);
export const freqToMidi = (f: number, a4 = 440) => 69 + 12 * Math.log2(f / a4);
export const centsBetween = (f: number, ref: number) => 1200 * Math.log2(f / ref);

export function noteOf(freq: number, a4 = 440): { name: string; octave: number; midi: number; cents: number } {
  const m = freqToMidi(freq, a4); const r = Math.round(m);
  return { name: NAMES[((r % 12) + 12) % 12], octave: Math.floor(r / 12) - 1, midi: r, cents: (m - r) * 100 };
}

/**
 * Fundamental of a single note (40–1000 Hz) by the YIN difference function with parabolic interpolation.
 * Returns null for silence or noise (clarity: 1 = perfectly periodic).
 */
export function detectPitch(buf: Float32Array, sampleRate: number, minHz = 60, maxHz = 1000): { freq: number; clarity: number } | null {
  let rms = 0; for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / buf.length);
  if (rms < 0.004) return null;
  const maxLag = Math.min(Math.floor(sampleRate / minHz), Math.floor(buf.length / 2));
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  const w = buf.length - maxLag;
  const d = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i < w; i++) { const x = buf[i] - buf[i + lag]; s += x * x; }
    d[lag] = s;
  }
  // Cumulative mean normalised difference.
  const cm = new Float32Array(maxLag + 1); cm[0] = 1; let run = 0;
  for (let lag = 1; lag <= maxLag; lag++) { run += d[lag]; cm[lag] = run ? (d[lag] * lag) / run : 1; }
  let best = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (cm[lag] < 0.12) { while (lag + 1 <= maxLag && cm[lag + 1] < cm[lag]) lag++; best = lag; break; }
  }
  if (best < 0) { // no dip under the threshold: take the global minimum if it is clear enough
    let m = Infinity; for (let lag = minLag; lag <= maxLag; lag++) if (cm[lag] < m) { m = cm[lag]; best = lag; }
    if (m > 0.3) return null;
  }
  const a = cm[best - 1] ?? cm[best]; const b = cm[best]; const c = cm[best + 1] ?? cm[best];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  const lag = best + (Math.abs(shift) < 1 ? shift : 0);
  return { freq: sampleRate / lag, clarity: Math.max(0, Math.min(1, 1 - b)) };
}

export interface StringTarget { index: number; name: string; midi: number; freq: number }
/** The six open strings of a tuning ("D A D F# B E"), low to high. */
export function stringTargets(tuning: string, a4 = 440): StringTarget[] {
  return tuningMidi(tuning).map((m, i) => ({ index: i, name: NAMES[m % 12], midi: m, freq: midiToFreq(m, a4) }));
}
/** The string a heard note belongs to, and how far off it is (cents, + = sharp). */
export function nearestString(freq: number, targets: StringTarget[]): { target: StringTarget; cents: number } {
  let best = targets[0]; let bc = Infinity;
  for (const t of targets) { const c = centsBetween(freq, t.freq); if (Math.abs(c) < Math.abs(bc)) { best = t; bc = c; } }
  return { target: best, cents: bc };
}

/**
 * How far the strong partials of a spectrum sit from the equal-tempered grid (A = a4), in cents: a whole guitar
 * tuned flat or sharp shows up as a shift. `mags` are linear magnitudes of an FFT with bin width `binHz`.
 * Returns the magnitude-weighted median offset of peaks between 180 and 1400 Hz, or null if there are too few.
 */
export function spectrumOffset(mags: Float32Array, binHz: number, a4 = 440, exclude: [number, number][] = []): { cents: number; peaks: number } | null {
  const lo = Math.max(2, Math.floor(180 / binHz)); const hi = Math.min(mags.length - 2, Math.ceil(1400 / binHz));
  let max = 0; for (let i = lo; i <= hi; i++) if (mags[i] > max) max = mags[i];
  if (max <= 0) return null;
  const peaks: { c: number; w: number }[] = [];
  for (let i = lo; i <= hi; i++) {
    const m = mags[i];
    if (m < max * 0.12 || m < mags[i - 1] || m <= mags[i + 1] || m < mags[i - 2] || m < mags[i + 2]) continue;
    // Parabolic interpolation on log magnitudes.
    const a = Math.log(mags[i - 1] + 1e-12); const b = Math.log(m + 1e-12); const c = Math.log(mags[i + 1] + 1e-12);
    const p = 0.5 * (a - c) / (a - 2 * b + c || 1);
    const f = (i + (Math.abs(p) < 1 ? p : 0)) * binHz;
    if (exclude.some(([a, b]) => f >= a && f <= b)) continue; // e.g. our own metronome click
    const mm = freqToMidi(f, a4);
    peaks.push({ c: (mm - Math.round(mm)) * 100, w: m });
  }
  if (peaks.length < 3) return null;
  peaks.sort((x, y) => x.c - y.c);
  const total = peaks.reduce((s, p) => s + p.w, 0);
  let acc = 0;
  for (const p of peaks) { acc += p.w; if (acc >= total / 2) return { cents: p.c, peaks: peaks.length }; }
  return { cents: peaks[peaks.length - 1].c, peaks: peaks.length };
}

/** Rolling judgement for the live check: median of recent readings; warn past `limit` cents once enough are in. */
export class TuneWatch {
  private readings: number[] = [];
  constructor(private size = 40, private limit = 15) {}
  add(cents: number) { this.readings.push(cents); if (this.readings.length > this.size) this.readings.shift(); }
  clear() { this.readings = []; }
  get state(): { cents: number; off: boolean; enough: boolean } {
    const r = [...this.readings].sort((a, b) => a - b);
    const enough = r.length >= Math.min(12, this.size);
    const cents = r.length ? r[Math.floor(r.length / 2)] : 0;
    return { cents, off: enough && Math.abs(cents) > this.limit, enough };
  }
}
