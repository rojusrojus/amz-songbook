// A small synthesised drum kit for playing a groove through the metronome: no samples shipped, all Web Audio.
import type { Lane } from '../../shared/drums';

let noise: AudioBuffer | null = null;
function noiseBuf(a: AudioContext) {
  if (noise && noise.sampleRate === a.sampleRate) return noise;
  noise = a.createBuffer(1, a.sampleRate, a.sampleRate);
  const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}

function env(a: AudioContext, when: number, peak: number, decay: number) {
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
  g.connect(a.destination);
  return g;
}

function hiss(a: AudioContext, when: number, peak: number, decay: number, filter: BiquadFilterType, freq: number, q = 0.7) {
  const s = a.createBufferSource(); s.buffer = noiseBuf(a);
  const f = a.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
  s.connect(f).connect(env(a, when, peak, decay));
  s.start(when, Math.random() * 0.5); s.stop(when + decay + 0.02);
}

function thump(a: AudioContext, when: number, peak: number, from: number, to: number, decay: number) {
  const o = a.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(from, when); o.frequency.exponentialRampToValueAtTime(to, when + decay * 0.7);
  o.connect(env(a, when, peak, decay));
  o.start(when); o.stop(when + decay + 0.02);
}

/** One drum hit at audio time `when`; `accent` for beat 1. */
export function drum(a: AudioContext, lane: Lane, when: number, volume: number, accent = false) {
  const v = volume * (accent ? 1 : 0.85);
  const w = globalThis as { amzDrumHits?: Record<string, number> }; (w.amzDrumHits ??= {})[lane] = (w.amzDrumHits[lane] ?? 0) + 1; // for the smoke test
  switch (lane) {
    case 'kick': thump(a, when, v * 0.9, 140, 45, 0.28); break;
    case 'sn': hiss(a, when, v * 0.45, 0.16, 'bandpass', 1800, 0.6); thump(a, when, v * 0.3, 240, 160, 0.08); break;
    case 'hh': hiss(a, when, v * 0.22, 0.045, 'highpass', 7500); break;
    case 'oh': hiss(a, when, v * 0.22, 0.28, 'highpass', 6500); break;
    case 'ride': hiss(a, when, v * 0.14, 0.35, 'bandpass', 5200, 2); break;
    case 'crash': hiss(a, when, v * 0.3, 1.1, 'highpass', 4500); break;
    case 'tom': thump(a, when, v * 0.6, 180, 110, 0.22); break;
  }
}
