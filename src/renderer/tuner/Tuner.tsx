import { useEffect, useRef, useState } from 'react';
import { detectPitch, nearestString, stringTargets } from '../../shared/pitch';
import { acquireMic, micAvailable, releaseMic } from './mic';

/** In tune within ±5¢; once in tune a string stays ✓ until it is heard more than 10¢ off. */
export function stringState(cents: number | undefined, wasIn: boolean): 'unheard' | 'in' | 'near' | 'off' {
  if (cents === undefined) return 'unheard';
  const a = Math.abs(cents);
  if (a < 5 || (wasIn && a <= 10)) return 'in';
  return a < 15 ? 'near' : 'off';
}

/**
 * Tuner strip at the top of the stage: listens whenever it is shown, and shows the song's strings and which are in tune.
 * Stop playing and pluck one string at a time: that string lights up with how far off it is.
 */
export function TunerStrip({ tuning, onHide, live, onLive, liveState }: {
  tuning: string; onHide: () => void;
  /** Live tune check: keeps listening while you play chords and warns when the guitar drifts. */
  live: boolean; onLive: (on: boolean) => void; liveState: { cents: number; off: boolean; listening: boolean; error: string };
}) {
  const targets = stringTargets(tuning);
  const [err, setErr] = useState('');
  const [reads, setReads] = useState<Record<number, { cents: number; at: number }>>({});
  const [inTune, setInTune] = useState<Set<number>>(new Set());
  const [now, setNow] = useState<number | null>(null); // the string being plucked right now
  const heard = useRef(0);
  useEffect(() => {
    setReads({}); setInTune(new Set()); setNow(null); setErr('');
    if (!micAvailable()) { setErr('no microphone here'); return; }
    let raf = 0; let alive = true; let last = 0;
    const buf = new Float32Array(4096);
    acquireMic().then(({ ctx, analyser }) => {
      const loop = (t: number) => {
        if (!alive) return;
        raf = requestAnimationFrame(loop);
        if (t - last < 50) return; last = t;
        analyser.getFloatTimeDomainData(buf);
        const p = detectPitch(buf, ctx.sampleRate, 60, 700);
        if (!p || p.clarity < 0.9) { if (t - heard.current > 1200) setNow(null); return; }
        const n = nearestString(p.freq, targets);
        if (Math.abs(n.cents) > 60) return; // a note between strings (melody, a chord tone): not tuning
        heard.current = t;
        const i = n.target.index;
        setNow(i);
        setReads(r => {
          const prev = r[i]; const cents = prev && t - prev.at < 400 ? prev.cents * 0.6 + n.cents * 0.4 : n.cents;
          return { ...r, [i]: { cents, at: t } };
        });
        setInTune(s => {
          const a = Math.abs(n.cents);
          if (a < 5 && !s.has(i)) return new Set(s).add(i);
          if (a > 10 && s.has(i)) { const c = new Set(s); c.delete(i); return c; }
          return s;
        });
      };
      raf = requestAnimationFrame(loop);
    }).catch(e => setErr(`microphone not available (${e instanceof Error ? e.message : e}): allow it in System Settings → Privacy & Security → Microphone`));
    return () => { alive = false; cancelAnimationFrame(raf); releaseMic(); };
  }, [tuning]);

  const tuned = targets.filter(t => inTune.has(t.index)).length;
  const n = targets.length;
  return (
    <section className="tune-strip" aria-label="Tuner">
      <span className="ts-name" data-tip={`${tuning}: stop playing and pluck one string at a time`}>🎸 {tuned === n ? <b className="ts-all">All in tune</b> : <>{tuned}/{n} in tune</>}</span>
      {err ? <span className="error small">Tuner: {err}</span> : (
        <span className="ts-strings">
          {targets.map(t => {
            const r = reads[t.index]; const st = stringState(r?.cents, inTune.has(t.index));
            const c = r ? Math.max(-50, Math.min(50, r.cents)) : 0;
            const label = st === 'unheard' ? 'not checked' : st === 'in' ? 'in tune' : `${Math.round(Math.abs(r!.cents))} cents ${r!.cents < 0 ? 'flat, tune up' : 'sharp, tune down'}`;
            return (
              <span key={t.index} className={`ts-string ${st} ${now === t.index ? 'now' : ''}`} aria-label={`String ${n - t.index} ${t.name}: ${label}`} data-state={st}>
                <span className="ts-note">{t.name}<sub>{n - t.index}</sub></span>
                <span className="ts-val">{st === 'unheard' ? '·' : st === 'in' ? '✓' : `${r!.cents < 0 ? '↑' : '↓'}${Math.round(Math.abs(r!.cents))}¢`}</span>
                {now === t.index && <i className="ts-needle" style={{ left: `${50 + c}%` }} aria-hidden="true" />}
              </span>
            );
          })}
        </span>
      )}
      <button className={`small ts-live ${live ? 'on' : ''} ${live && liveState.off ? 'warn' : ''}`} onClick={() => onLive(!live)} aria-pressed={live} aria-label="Live tune check"
        data-tip={live ? 'Listening while you play chords: warns when the guitar drifts more than 15¢. Click to stop.' : 'Also listen while I play chords and warn me when the guitar drifts more than 15¢'}>
        {live && liveState.off ? `⚠ ${Math.abs(Math.round(liveState.cents))}¢ ${liveState.cents < 0 ? 'flat' : 'sharp'}` : <>{live ? '⟳ ' : ''}<span className="long">While playing</span><span className="short">Live</span></>}
      </button>
      <button className="small ts-hide" onClick={onHide} aria-label="Hide tuner" data-tip="Hide the tuner (🎸 or U shows it again)">✕</button>
    </section>
  );
}
