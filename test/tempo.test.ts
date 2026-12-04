import { describe, expect, it } from 'vitest';
import { analyzeTempo, downmix } from '../src/shared/tempo';

/** A seeded random generator, so the made-up recordings are the same every run. */
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }

/**
 * A made-up strummed guitar: a chord (a few decaying partials plus a noisy pick attack) on every beat, softer
 * strums on the off-beats, bar 1 accented, human timing (±jitter ms), room noise. `bpmAt(t)` lets the tempo move.
 * `silent`: [from, to] seconds with no playing (a pause).
 */
function strums(opts: { bpmAt: (t: number) => number; seconds: number; sr?: number; jitterMs?: number; eighths?: boolean; silent?: [number, number]; seed?: number }) {
  const sr = opts.sr ?? 44100; const r = rng(opts.seed ?? 1);
  const x = new Float32Array(Math.round(opts.seconds * sr));
  const chords = [[98, 147, 196, 247, 294, 392], [131, 196, 262, 330, 392], [165, 247, 330, 392, 494], [147, 220, 294, 370, 440]];
  const onsets: number[] = [];
  let t = 0.6; let beat = 0;
  while (t < opts.seconds - 0.5) {
    const hits: [number, number][] = [[t, beat % 4 === 0 ? 1 : 0.8]];
    const period = 60 / opts.bpmAt(t);
    if (opts.eighths) hits.push([t + period / 2, 0.45]);
    for (const [ht, amp] of hits) {
      if (opts.silent && ht >= opts.silent[0] && ht < opts.silent[1]) continue;
      const at = ht + ((r() - 0.5) * 2 * (opts.jitterMs ?? 10)) / 1000;
      if (amp >= 0.8) onsets.push(at);
      const ch = chords[Math.floor(beat / 4) % chords.length];
      const start = Math.round(at * sr); const len = Math.min(x.length - start, Math.round(sr * 1.2));
      for (let i = 0; i < len; i++) {
        const tt = i / sr; let v = 0;
        for (const f of ch) v += Math.sin(2 * Math.PI * f * tt) * Math.exp(-tt / 0.35);
        v += (r() - 0.5) * 3 * Math.exp(-tt / 0.012); // pick attack
        x[start + i] += 0.06 * amp * v;
      }
    }
    t += period; beat++;
  }
  for (let i = 0; i < x.length; i++) x[i] += (r() - 0.5) * 0.004;
  return { x, sr, onsets };
}

const run = (s: { x: Float32Array; sr: number }, hint?: number) => { const d = downmix([s.x], s.sr); return analyzeTempo(d.x, d.sr, hint)!; };
const sameOrOctave = (a: number, b: number) => [b / 2, b, b * 2].some(v => Math.abs(a - v) <= v * 0.015);

describe('listening for the tempo', () => {
  for (const bpm of [64, 72, 96, 120, 138]) {
    it(`a steady strummed song at ${bpm} BPM → ${bpm} ± 0.7`, () => {
      const res = run(strums({ bpmAt: () => bpm, seconds: 40, seed: bpm }), bpm);
      expect(Math.abs(res.bpm - bpm)).toBeLessThanOrEqual(0.7);
      expect(res.steady).toBe(true);
      expect(res.clarity).not.toBe('weak');
    });
  }
  it('without a hint it finds the beat or half / double of it, and offers the other readings', () => {
    for (const bpm of [72, 110, 150]) {
      const res = run(strums({ bpmAt: () => bpm, seconds: 30, eighths: true, seed: 3 + bpm }));
      expect(sameOrOctave(res.bpm, bpm)).toBe(true);
      expect([res.bpm, ...res.alternatives].some(b => Math.abs(b - bpm) <= bpm * 0.015)).toBe(true);
    }
  });
  it('the hint settles half against double time: 8th-note strumming at 70 is 70, not 140', () => {
    const s = strums({ bpmAt: () => 70, seconds: 40, eighths: true, seed: 9 });
    expect(Math.abs(run(s, 72).bpm - 70)).toBeLessThanOrEqual(0.7);
    expect(Math.abs(run(s, 136).bpm - 140)).toBeLessThanOrEqual(1.4);
  });
  it('beats land on the strums (within 35 ms) and start where the playing starts', () => {
    const s = strums({ bpmAt: () => 90, seconds: 30, jitterMs: 8, seed: 5 });
    const res = run(s, 90);
    const near = res.beats.filter(b => s.onsets.some(o => Math.abs(o - b) < 0.035)).length;
    expect(near / res.beats.length).toBeGreaterThan(0.9);
    expect(Math.abs(res.firstBeat - s.onsets[0])).toBeLessThan(0.05);
  });
  it('a pause of a few bars does not throw the tempo off', () => {
    const res = run(strums({ bpmAt: () => 84, seconds: 45, silent: [18, 26], seed: 11 }), 84);
    expect(Math.abs(res.bpm - 84)).toBeLessThanOrEqual(0.8);
  });
  it('a song that speeds up from 72 to 80 is reported as speeding up', () => {
    const res = run(strums({ bpmAt: t => 72 + (8 * t) / 60, seconds: 60, seed: 13 }), 74);
    expect(res.steady).toBe(false);
    expect(Math.abs(res.startBpm - 73)).toBeLessThanOrEqual(2);
    expect(Math.abs(res.endBpm - 79)).toBeLessThanOrEqual(2);
    expect(res.curve.length).toBeGreaterThan(5);
  });
  it('silence or a few seconds: no reading', () => {
    expect(analyzeTempo(new Float32Array(11025 * 10), 11025)).toBeNull();
    const short = strums({ bpmAt: () => 100, seconds: 2.5 });
    expect(run(short)).toBeNull();
  });
});
