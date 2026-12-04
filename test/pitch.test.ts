import { describe, expect, it } from 'vitest';
import { centsBetween, detectPitch, midiToFreq, nearestString, noteOf, spectrumOffset, stringTargets, TuneWatch } from '../src/shared/pitch';

const SR = 48000;
/** A plucked-string-like tone: fundamental + decaying harmonics. */
function tone(freq: number, n = 4096, harmonics = [1, 0.6, 0.4, 0.25, 0.15]) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = harmonics.reduce((s, a, k) => s + a * Math.sin(2 * Math.PI * freq * (k + 1) * (i / SR)), 0) * 0.2;
  return b;
}
/** Magnitude spectrum by a plain DFT over a band (tests only). */
function spectrum(buf: Float32Array, binHz: number, maxHz: number) {
  const n = Math.round(SR / binHz); const bins = Math.ceil(maxHz / binHz) + 3;
  const mags = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    let re = 0; let im = 0;
    for (let i = 0; i < Math.min(n, buf.length); i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)); const a = (2 * Math.PI * k * i) / n; re += buf[i] * w * Math.cos(a); im -= buf[i] * w * Math.sin(a); }
    mags[k] = Math.hypot(re, im);
  }
  return mags;
}

describe('pitch of one string', () => {
  it('finds each open string of standard tuning within 1 cent', () => {
    for (const t of stringTargets('E A D G B E')) {
      const p = detectPitch(tone(t.freq), SR)!;
      expect(Math.abs(centsBetween(p.freq, t.freq)), t.name).toBeLessThan(1);
    }
  });
  it('a low E 20 cents flat reads as E, −20 cents, on string 6', () => {
    const f = midiToFreq(40) * 2 ** (-20 / 1200);
    const p = detectPitch(tone(f), SR)!;
    expect(noteOf(p.freq)).toMatchObject({ name: 'E', octave: 2 });
    const s = nearestString(p.freq, stringTargets('E A D G B E'));
    expect(s.target.index).toBe(0);
    expect(s.cents).toBeCloseTo(-20, 0);
  });
  it('open tunings: D A D F# B E targets', () => {
    expect(stringTargets('D A D F# B E').map(t => `${t.name}${t.midi}`)).toEqual(['D38', 'A45', 'D50', 'F#54', 'B59', 'E64']);
  });
  it('silence is no pitch', () => { expect(detectPitch(new Float32Array(4096), SR)).toBeNull(); });
});

describe('live check from the spectrum', () => {
  const chord = (detune: number) => {
    // G major-ish: G2 B2 D3 G3 B3 G4, all shifted by `detune` cents
    const n = 16384; const buf = new Float32Array(n);
    for (const m of [43, 47, 50, 55, 59, 67]) { const t = tone(midiToFreq(m) * 2 ** (detune / 1200), n); for (let i = 0; i < n; i++) buf[i] += t[i]; }
    return buf;
  };
  it('an in-tune chord reads near 0; a chord 25 cents flat reads about −25', () => {
    const binHz = SR / 16384;
    const ok = spectrumOffset(spectrum(chord(0), binHz, 1500), binHz)!;
    const flat = spectrumOffset(spectrum(chord(-25), binHz, 1500), binHz)!;
    expect(Math.abs(ok.cents)).toBeLessThan(5);
    expect(flat.cents).toBeLessThan(-18);
    expect(flat.cents).toBeGreaterThan(-32);
  });
  it('warns only after enough readings past the limit', () => {
    const w = new TuneWatch(20, 15);
    for (let i = 0; i < 5; i++) w.add(-30);
    expect(w.state.off).toBe(false);
    for (let i = 0; i < 10; i++) w.add(-28);
    expect(w.state).toMatchObject({ off: true, enough: true });
    w.clear(); for (let i = 0; i < 20; i++) w.add(i % 2 ? 4 : -3);
    expect(w.state.off).toBe(false);
  });
});
