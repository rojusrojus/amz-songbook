import { useEffect, useRef, useState } from 'react';
import { detectPitch, nearestString, noteOf, stringTargets, type StringTarget } from '../../shared/pitch';
import { acquireMic, micAvailable, releaseMic } from './mic';

/** Guitar tuner for the song's tuning: pluck one string; the needle shows how far off it is. */
export function Tuner({ tuning, onClose, live, onLive, liveState }: {
  tuning: string; onClose: () => void;
  /** Live tune check: keeps listening while you play and warns when the guitar drifts. */
  live: boolean; onLive: (on: boolean) => void; liveState: { cents: number; off: boolean; listening: boolean; error: string };
}) {
  const targets = stringTargets(tuning);
  const [err, setErr] = useState('');
  const [read, setRead] = useState<{ note: string; target: StringTarget; cents: number; freq: number } | null>(null);
  const [done, setDone] = useState<Set<number>>(new Set());
  const hold = useRef(0);
  useEffect(() => {
    if (!micAvailable()) { setErr('The tuner needs the microphone. On the iPad over home Wi-Fi the browser does not allow it: use the Mac.'); return; }
    let raf = 0; let alive = true; let last = 0;
    const buf = new Float32Array(4096);
    acquireMic().then(({ ctx, analyser }) => {
      const loop = (now: number) => {
        if (!alive) return;
        raf = requestAnimationFrame(loop);
        if (now - last < 50) return; last = now;
        analyser.getFloatTimeDomainData(buf);
        const p = detectPitch(buf, ctx.sampleRate, 60, 700);
        if (!p || p.clarity < 0.85) { if (now - hold.current > 1500) setRead(null); return; }
        hold.current = now;
        const n = nearestString(p.freq, targets);
        const nn = noteOf(p.freq);
        setRead(r => ({ note: `${nn.name}${nn.octave}`, target: n.target, freq: p.freq, cents: r && r.target.index === n.target.index ? r.cents * 0.6 + n.cents * 0.4 : n.cents }));
        if (Math.abs(n.cents) < 5) setDone(d => (d.has(n.target.index) ? d : new Set(d).add(n.target.index)));
      };
      raf = requestAnimationFrame(loop);
    }).catch(e => setErr(`Microphone not available: ${e instanceof Error ? e.message : e}. Allow it in System Settings → Privacy & Security → Microphone.`));
    return () => { alive = false; cancelAnimationFrame(raf); releaseMic(); };
  }, [tuning]);

  const c = read ? Math.max(-50, Math.min(50, read.cents)) : 0;
  const state = !read ? 'idle' : Math.abs(read.cents) < 5 ? 'in' : Math.abs(read.cents) < 15 ? 'near' : 'off';
  return (
    <section className="tuner" aria-label="Tuner">
      <header className="row between"><strong>Tuner · {tuning}</strong><button className="small" onClick={onClose} aria-label="Close tuner">✕</button></header>
      {err ? <p className="error small">{err}</p> : <>
        <div className={`tuner-read ${state}`}>
          <span className="tuner-note">{read ? read.target.name : '—'}<small>{read ? ` string ${6 - read.target.index}` : ''}</small></span>
          <span className="tuner-cents">{read ? `${read.cents > 0 ? '+' : ''}${read.cents.toFixed(0)}¢ ${Math.abs(read.cents) < 5 ? 'in tune' : read.cents < 0 ? '↑ tune up' : '↓ tune down'}` : 'Pluck one string'}</span>
        </div>
        <div className="tuner-meter" aria-hidden="true">
          <i className="tuner-zero" /><i className={`tuner-needle ${state}`} style={{ left: `${50 + c}%` }} />
        </div>
        <div className="tuner-strings">
          {targets.map(t => <span key={t.index} className={`tuner-string ${read?.target.index === t.index ? 'now' : ''} ${done.has(t.index) ? 'ok' : ''}`}>{t.name}{done.has(t.index) ? ' ✓' : ''}</span>)}
        </div>
        <p className="muted small">{read ? `Heard ${read.note} · ${read.freq.toFixed(1)} Hz` : 'Low string on the left. Green ✓ = tuned this time.'}</p>
      </>}
      <label className="check live-check">
        <input type="checkbox" checked={live} onChange={e => onLive(e.target.checked)} aria-label="Live tune check" />
        <span>Live tune check: keep listening while I play and warn me when the guitar drifts more than 15¢
          {live && <small className="muted"> · {liveState.error ? liveState.error : liveState.off ? `now ~${Math.abs(Math.round(liveState.cents))}¢ ${liveState.cents < 0 ? 'flat' : 'sharp'}` : liveState.listening ? 'listening' : 'starting…'}</small>}</span>
      </label>
    </section>
  );
}
