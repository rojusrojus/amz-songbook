// Listening for the tempo: where notes start (strums, sung syllables) → the beat period → the beats themselves,
// and how the tempo moves through the song. Pure maths on mono samples; runs on the Mac, nothing is kept.
//
// 1. Onset strength: spectral flux of log-compressed magnitudes (~86 frames/s).
// 2. Tempo: autocorrelation of the onset strength, with the beat's multiples counted in and a gentle preference for
//    moderate tempos (or, when given, for the octave the song is already set to: 70 or 140 is a matter of counting).
// 3. Beats: dynamic programming (Ellis 2007): beats sit on strong onsets about one period apart.
// 4. The final tempo is a straight-line fit through the beats, so it is accurate to a fraction of a BPM.

export interface TempoResult {
  bpm: number; // overall, rounded to 0.1
  /** How clearly the beat came through: share of beat energy over the average (≥ 1.6 clear, ≥ 1.25 fair). */
  strength: number;
  clarity: 'clear' | 'fair' | 'weak';
  beats: number[]; // seconds, while music is playing
  firstBeat: number; // seconds
  startBpm: number; endBpm: number; // first and last quarter
  steady: boolean;
  /** Local tempo through the song: [seconds, bpm] every few beats. */
  curve: [number, number][];
  /** Other readings: half and double time. */
  alternatives: number[];
  seconds: number;
}

const TARGET_SR = 11025;
const FRAME = 1024;
const HOP = 128;

/** Mono at about 11 kHz (box-averaged): plenty for onsets, and fast. */
export function downmix(channels: Float32Array[], sampleRate: number): { x: Float32Array; sr: number } {
  const n = channels[0]?.length ?? 0;
  const k = Math.max(1, Math.round(sampleRate / TARGET_SR));
  const out = new Float32Array(Math.floor(n / k));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let j = 0; j < k; j++) for (const ch of channels) s += ch[i * k + j];
    out[i] = s / (k * channels.length);
  }
  return { x: out, sr: sampleRate / k };
}

/** In-place radix-2 FFT (re, im of length 2^m). */
export function fft(re: Float64Array, im: Float64Array, cos: Float64Array, sin: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len; const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]; const wi = -sin[k * step];
        const a = i + k; const b = a + half;
        const xr = re[b] * wr - im[b] * wi; const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}

/** Onset strength per frame (frame rate = sr / HOP) and the loudness per frame. */
export function onsetEnvelope(x: Float32Array, sr: number): { env: Float32Array; energy: Float32Array; fps: number } {
  const frames = Math.max(0, Math.floor((x.length - FRAME) / HOP) + 1);
  const env = new Float32Array(frames); const energy = new Float32Array(frames);
  const win = new Float64Array(FRAME); for (let i = 0; i < FRAME; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
  const cos = new Float64Array(FRAME / 2); const sin = new Float64Array(FRAME / 2);
  for (let i = 0; i < FRAME / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / FRAME); sin[i] = Math.sin((2 * Math.PI * i) / FRAME); }
  const re = new Float64Array(FRAME); const im = new Float64Array(FRAME);
  const bins = FRAME / 2; const lo = Math.max(1, Math.floor((40 * FRAME) / sr)); const hi = Math.min(bins, Math.ceil((5000 * FRAME) / sr));
  let prev = new Float64Array(bins); let cur = new Float64Array(bins);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP; let e = 0;
    for (let i = 0; i < FRAME; i++) { const v = x[o + i]; e += v * v; re[i] = v * win[i]; im[i] = 0; }
    energy[f] = Math.sqrt(e / FRAME);
    fft(re, im, cos, sin);
    let flux = 0;
    for (let b = lo; b < hi; b++) {
      cur[b] = Math.log1p(1000 * Math.hypot(re[b], im[b]) / FRAME);
      const d = cur[b] - prev[b]; if (d > 0) flux += d;
    }
    env[f] = f ? flux : 0;
    const t = prev; prev = cur; cur = t;
  }
  // Remove the slowly moving part (loud passages) and keep the rises; scale to unit spread.
  const fps = sr / HOP; const w = Math.max(1, Math.round(fps * 0.4));
  const out = new Float32Array(frames); let acc = 0;
  const cs = new Float64Array(frames + 1); for (let i = 0; i < frames; i++) cs[i + 1] = cs[i] + env[i];
  for (let i = 0; i < frames; i++) {
    const a = Math.max(0, i - w); const b = Math.min(frames, i + w + 1);
    out[i] = Math.max(0, env[i] - (cs[b] - cs[a]) / (b - a)); acc += out[i] * out[i];
  }
  const sd = Math.sqrt(acc / Math.max(1, frames)) || 1;
  for (let i = 0; i < frames; i++) out[i] /= sd;
  return { env: out, energy, fps };
}

const lagOf = (bpm: number, fps: number) => (60 * fps) / bpm;

/** Score of every candidate tempo (BPM 40–240 in 0.5 steps) from the autocorrelation of the onset strength. */
function tempoScores(env: Float32Array, fps: number): { bpm: number; score: number }[] {
  const maxLag = Math.ceil(lagOf(40, fps) * 2) + 2;
  const n = env.length;
  const ac = new Float64Array(maxLag + 1);
  for (let l = 1; l <= maxLag && l < n; l++) { let s = 0; for (let i = l; i < n; i++) s += env[i] * env[i - l]; ac[l] = s / (n - l); }
  const at = (lag: number) => { const i = Math.floor(lag); const f = lag - i; return i + 1 > maxLag ? 0 : ac[i] * (1 - f) + ac[i + 1] * f; };
  const out: { bpm: number; score: number }[] = [];
  for (let bpm = 40; bpm <= 240; bpm += 0.5) {
    const l = lagOf(bpm, fps);
    const raw = at(l) + 0.5 * at(2 * l) + 0.25 * at(l / 2);
    out.push({ bpm, score: raw });
  }
  return out;
}

/** Beat frames, one period apart give or take, on strong onsets (dynamic programming). */
function trackBeats(env: Float32Array, period: number, tightness = 120): number[] {
  const n = env.length; if (!n) return [];
  const score = new Float64Array(n); const from = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2); const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = 0; let arg = -1;
    for (let p = t - hi; p <= t - lo; p++) {
      if (p < 0) continue;
      const d = Math.log((t - p) / period);
      const s = score[p] - tightness * d * d;
      if (arg < 0 || s > best) { best = s; arg = p; }
    }
    score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
    from[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // End on the best-scoring frame within the last period.
  let end = n - 1; for (let t = Math.max(0, n - Math.round(period)); t < n; t++) if (score[t] > score[end]) end = t;
  const beats: number[] = [];
  for (let t = end; t >= 0; t = from[t]) beats.push(t);
  return beats.reverse();
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/**
 * Seconds per beat: a least-squares line through (beat number, time). Beat numbers count the beats in a pause too
 * (a gap of about 3 periods = 3 beats), so a silent bar does not bend the line.
 */
function slope(ts: number[], period = 0): number {
  const n = ts.length; if (n < 2) return 0;
  const p = period || median(ts.slice(1).map((t, i) => t - ts[i]));
  const idx = [0]; for (let i = 1; i < n; i++) idx.push(idx[i - 1] + Math.max(1, Math.round((ts[i] - ts[i - 1]) / p)));
  const mx = idx.reduce((a, b) => a + b, 0) / n; const my = ts.reduce((a, b) => a + b, 0) / n;
  let sxy = 0; let sxx = 0; ts.forEach((t, i) => { sxy += (idx[i] - mx) * (t - my); sxx += (idx[i] - mx) ** 2; });
  return sxx ? sxy / sxx : 0;
}

/**
 * The tempo of a recording. `hint`: the BPM the song is set to now, used only to choose between half and double
 * time (the beat itself comes from the audio).
 */
export function analyzeTempo(x: Float32Array, sr: number, hint?: number): TempoResult | null {
  const { env, energy, fps } = onsetEnvelope(x, sr);
  const seconds = x.length / sr;
  if (env.length < fps * 4) return null; // under ~4 s: not enough to tell
  // Only where music plays: the loudness, smoothed over half a second, above 6 % of the loudest.
  const sm = new Float32Array(env.length); const w = Math.round(fps * 0.5);
  { const cs = new Float64Array(energy.length + 1); for (let i = 0; i < energy.length; i++) cs[i + 1] = cs[i] + energy[i];
    for (let i = 0; i < energy.length; i++) { const a = Math.max(0, i - w); const b = Math.min(energy.length, i + w + 1); sm[i] = (cs[b] - cs[a]) / (b - a); } }
  let loud = 0; for (const v of sm) if (v > loud) loud = v;
  if (loud < 1e-4) return null;
  const active = (i: number) => sm[i] > loud * 0.06;
  const envA = env.map((v, i) => (active(i) ? v : 0));

  const scores = tempoScores(envA, fps);
  // Prefer moderate tempos a little (log-Gaussian around 100 BPM, two octaves wide).
  const weighted = scores.map(s => ({ bpm: s.bpm, score: s.score * Math.exp(-0.5 * (Math.log2(s.bpm / 100) / 1.2) ** 2) }));
  let best = weighted.reduce((a, b) => (b.score > a.score ? b : a));
  const scoreAt = (bpm: number) => scores.reduce((a, b) => (Math.abs(b.bpm - bpm) < Math.abs(a.bpm - bpm) ? b : a)).score;
  if (hint && hint > 0) {
    // Half or double time are both "right"; follow the song's current counting if that reading is strong enough.
    const options = [best.bpm / 2, best.bpm, best.bpm * 2].filter(b => b >= 40 && b <= 240);
    const near = options.reduce((a, b) => (Math.abs(Math.log2(b / hint)) < Math.abs(Math.log2(a / hint)) ? b : a));
    if (near !== best.bpm && Math.abs(Math.log2(near / hint)) < 0.35 && scoreAt(near) > scoreAt(best.bpm) * 0.4) best = { bpm: near, score: scoreAt(near) };
  }
  const frames = trackBeats(envA, lagOf(best.bpm, fps)).filter(f => active(f));
  if (frames.length < 6) return null;
  const beats = frames.map(f => (f * HOP + FRAME / 2) / sr);
  const spb = slope(beats, 60 / best.bpm);
  const bpm = Math.round((60 / spb) * 10) / 10;
  // Tempo along the song: 8-beat windows.
  const curve: [number, number][] = [];
  for (let i = 0; i + 8 < beats.length; i += 4) {
    const s = slope(beats.slice(i, i + 9), spb);
    if (s > 0) curve.push([Math.round(beats[i + 4] * 10) / 10, Math.round((60 / s) * 10) / 10]);
  }
  const q = Math.max(1, Math.floor(curve.length / 4));
  const startBpm = curve.length ? median(curve.slice(0, q).map(c => c[1])) : bpm;
  const endBpm = curve.length ? median(curve.slice(-q).map(c => c[1])) : bpm;
  const spread = curve.length ? Math.max(...curve.map(c => Math.abs(c[1] - bpm))) : 0;
  const steady = Math.abs(endBpm - startBpm) / bpm < 0.03 && spread / bpm < 0.06;
  // How clearly: onset strength on the beats against the average while playing.
  let on = 0; for (const f of frames) on += Math.max(envA[f - 1] ?? 0, envA[f], envA[f + 1] ?? 0);
  let all = 0; let cnt = 0; for (let i = 0; i < envA.length; i++) if (active(i)) { all += envA[i]; cnt++; }
  const strength = Math.round(((on / frames.length) / (all / Math.max(1, cnt) || 1)) * 100) / 100;
  return {
    bpm, strength, clarity: strength >= 1.6 ? 'clear' : strength >= 1.25 ? 'fair' : 'weak',
    beats, firstBeat: beats[0], startBpm, endBpm, steady, curve,
    alternatives: [bpm / 2, bpm * 2].filter(b => b >= 30 && b <= 260).map(b => Math.round(b * 10) / 10),
    seconds,
  };
}
