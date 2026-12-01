// Metronome scheduled on the audio clock (sample-accurate), not on screen frames.
// The stage tells it where beat N falls in time; it schedules clicks ~120 ms ahead.

let ctx: AudioContext | null = null;
export function audio(): AudioContext | null {
  try { ctx ??= new AudioContext(); if (ctx.state === 'suspended') void ctx.resume(); return ctx; } catch { return null; }
}

export class Metronome {
  private timer = 0;
  private next = 0; // next beat number to schedule
  private anchor = { time: 0, beat: 0, rate: 1 }; // audio time at which `beat` happens; beats per second
  private bpb = 4;
  volume = 0.6;
  muted = false;

  /** Beat `beat` happens at audio time `time`; `rate` beats per second. */
  setAnchor(time: number, beat: number, rate: number, beatsPerBar: number) {
    this.anchor = { time, beat, rate }; this.bpb = beatsPerBar;
    this.next = Math.ceil(beat - 1e-6);
  }

  start() {
    const a = audio(); if (!a) return;
    this.stop();
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  stop() { window.clearInterval(this.timer); this.timer = 0; }

  private schedule() {
    const a = audio(); if (!a) return;
    const horizon = a.currentTime + 0.12;
    for (;;) {
      const t = this.anchor.time + (this.next - this.anchor.beat) / this.anchor.rate;
      if (t > horizon) break;
      if (t >= a.currentTime - 0.01 && !this.muted && this.volume > 0) tick(a, Math.max(t, a.currentTime), ((this.next % this.bpb) + this.bpb) % this.bpb === 0, this.volume);
      this.next++;
    }
  }
}

/** A short woodblock-like tick; the downbeat is higher and a little louder. */
export function tick(a: AudioContext, when: number, accent: boolean, volume: number) {
  const o = a.createOscillator(); const g = a.createGain();
  o.type = 'triangle';
  o.frequency.value = accent ? 1600 : 1100;
  const peak = Math.max(0.0002, volume * (accent ? 0.5 : 0.32));
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(peak, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
  o.connect(g).connect(a.destination);
  o.start(when); o.stop(when + 0.07);
}
