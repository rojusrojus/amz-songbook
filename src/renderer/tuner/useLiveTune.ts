import { useEffect, useRef, useState } from 'react';
import { spectrumOffset, TuneWatch } from '../../shared/pitch';
import { acquireMic, micAvailable, releaseMic } from './mic';

/**
 * Live tune check: while on, listens to whatever is played (chords too) and reports when the guitar as a whole sits
 * more than `limit` cents off the A440 grid. Our own metronome click (1100 Hz) is left out.
 */
export function useLiveTune(on: boolean, limit = 15): { cents: number; off: boolean; listening: boolean; error: string } {
  const [st, setSt] = useState({ cents: 0, off: false, listening: false, error: '' });
  const watch = useRef(new TuneWatch(40, limit));
  useEffect(() => {
    if (!on) { setSt(s => ({ ...s, listening: false, off: false })); return; }
    if (!micAvailable()) { setSt(s => ({ ...s, error: 'no microphone here' })); return; }
    let alive = true; let timer = 0;
    watch.current.clear();
    acquireMic().then(({ ctx, analyser }) => {
      if (!alive) return;
      const db = new Float32Array(analyser.frequencyBinCount); const lin = new Float32Array(analyser.frequencyBinCount);
      const binHz = ctx.sampleRate / analyser.fftSize;
      setSt(s => ({ ...s, listening: true, error: '' }));
      timer = window.setInterval(() => {
        analyser.getFloatFrequencyData(db);
        let loud = -Infinity;
        for (let i = 0; i < db.length; i++) { lin[i] = 10 ** (db[i] / 20); if (db[i] > loud) loud = db[i]; }
        if (loud < -60) return; // quiet: nothing being played
        const r = spectrumOffset(lin, binHz, 440, [[1080, 1120]]);
        if (!r || r.peaks < 4) return;
        watch.current.add(r.cents);
        const w = watch.current.state;
        setSt(s => (s.off === w.off && Math.round(s.cents) === Math.round(w.cents) ? s : { ...s, cents: w.cents, off: w.off }));
      }, 300);
    }).catch(e => setSt(s => ({ ...s, error: String(e instanceof Error ? e.message : e) })));
    return () => { alive = false; window.clearInterval(timer); releaseMic(); };
  }, [on, limit]);
  return st;
}
