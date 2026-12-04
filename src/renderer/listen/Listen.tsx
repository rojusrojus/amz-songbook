import { useEffect, useRef, useState } from 'react';
import { analyzeTempo, downmix, type TempoResult } from '../../shared/tempo';
import { acquireMic, micAvailable, releaseMic } from '../tuner/mic';
import { logUsage } from '../usage';

type State =
  | { kind: 'idle' }
  | { kind: 'recording'; since: number }
  | { kind: 'working'; what: string }
  | { kind: 'done'; res: TempoResult; source: string }
  | { kind: 'error'; message: string };

const MAX_SECONDS = 10 * 60;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Listen for the tempo: play the song to the mic (you playing, or the recording from a speaker) or open an audio
 * file; the app finds the beat, the BPM and whether it moves. Nothing is saved: the audio is forgotten on close.
 */
export function Listen({ bpm, onUse, onClose, onBusy, disabled }: {
  bpm: number; onUse: (bpm: number) => void; onClose: () => void;
  /** Called before listening starts (stop playback and the click). */
  onBusy: () => void;
  /** Following another device: the leader sets the tempo. */
  disabled?: string;
}) {
  const [st, setSt] = useState<State>({ kind: 'idle' });
  const [level, setLevel] = useState(0);
  const [now, setNow] = useState(0);
  const [checking, setChecking] = useState(false);
  const rec = useRef<{ mr: MediaRecorder; chunks: Blob[]; raf: number; timer: number } | null>(null);
  const audioBuf = useRef<AudioBuffer | null>(null);
  const player = useRef<{ ctx: AudioContext } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const stopCheck = () => { if (player.current) { void player.current.ctx.close().catch(() => undefined); player.current = null; } setChecking(false); };
  const cleanupRec = () => {
    const r = rec.current; if (!r) return;
    rec.current = null; cancelAnimationFrame(r.raf); clearTimeout(r.timer);
    if (r.mr.state !== 'inactive') { r.mr.onstop = null; r.mr.stop(); }
    releaseMic();
  };
  useEffect(() => () => { cleanupRec(); stopCheck(); audioBuf.current = null; }, []);

  async function analyse(data: ArrayBuffer, source: string) {
    setSt({ kind: 'working', what: 'Listening for the beat…' });
    await new Promise(r => setTimeout(r, 30)); // let the message paint
    try {
      const ctx = new AudioContext();
      const buf = await ctx.decodeAudioData(data).finally(() => void ctx.close());
      if (buf.duration > MAX_SECONDS + 5) throw new Error(`That is ${fmt(buf.duration)} long: up to ${MAX_SECONDS / 60} minutes, please.`);
      audioBuf.current = buf;
      const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
      const t0 = performance.now();
      const d = downmix(chans, buf.sampleRate);
      const res = analyzeTempo(d.x, d.sr, bpm);
      logUsage('click', `listen: ${source}, ${res ? `${res.clarity} beat` : 'no beat'}`, performance.now() - t0);
      if (!res) { setSt({ kind: 'error', message: 'No steady beat in that: it may be too short (play at least 20 seconds), too quiet, or free tempo.' }); return; }
      setSt({ kind: 'done', res, source });
    } catch (e) {
      setSt({ kind: 'error', message: e instanceof Error && /decod|Unable|EncodingError/i.test(e.message + e.name) ? 'That file could not be read as audio. MP3, M4A/AAC, WAV, AIFF, FLAC and OGG work.' : e instanceof Error ? e.message : String(e) });
    }
  }

  async function startMic() {
    onBusy(); stopCheck();
    try {
      const { analyser, stream } = await acquireMic();
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      mr.onstop = () => { cleanupRec(); void new Blob(chunks, { type: mr.mimeType }).arrayBuffer().then(b => analyse(b, 'mic')); };
      const buf = new Float32Array(2048);
      const meter = () => {
        if (!rec.current) return;
        analyser.getFloatTimeDomainData(buf);
        let s = 0; for (const v of buf) s += v * v;
        setLevel(Math.min(1, Math.sqrt(s / buf.length) * 6)); setNow(performance.now());
        rec.current.raf = requestAnimationFrame(meter);
      };
      rec.current = { mr, chunks, raf: 0, timer: window.setTimeout(() => mr.state === 'recording' && mr.stop(), MAX_SECONDS * 1000) };
      mr.start(1000);
      const since = performance.now(); setNow(since);
      setSt({ kind: 'recording', since });
      rec.current.raf = requestAnimationFrame(meter);
    } catch (e) {
      cleanupRec();
      setSt({ kind: 'error', message: `Microphone not available: ${e instanceof Error ? e.message : e}. Allow it in System Settings → Privacy & Security → Microphone.` });
    }
  }
  const stopMic = () => { const r = rec.current; if (r && r.mr.state === 'recording') r.mr.stop(); };
  const cancelMic = () => { cleanupRec(); setSt({ kind: 'idle' }); };

  async function openFile(f: File | undefined) {
    if (!f) return;
    onBusy(); stopCheck();
    await analyse(await f.arrayBuffer(), 'file');
  }

  /** Play what was heard with a click on every beat found, to hear whether the beats are right. */
  function check(res: TempoResult) {
    if (checking) { stopCheck(); return; }
    const buf = audioBuf.current; if (!buf) return;
    const ctx = new AudioContext();
    const src = ctx.createBufferSource(); src.buffer = buf;
    const music = ctx.createGain(); music.gain.value = 0.8; src.connect(music).connect(ctx.destination);
    const t0 = ctx.currentTime + 0.1;
    res.beats.forEach((b, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = i % 4 === 0 ? 1500 : 1000;
      g.gain.setValueAtTime(0.0001, t0 + b); g.gain.exponentialRampToValueAtTime(0.5, t0 + b + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t0 + b + 0.05);
      o.connect(g).connect(ctx.destination); o.start(t0 + b); o.stop(t0 + b + 0.06);
    });
    src.start(t0);
    src.onended = () => stopCheck();
    player.current = { ctx }; setChecking(true);
  }

  const round = (b: number) => Math.round(b);
  return (
    <section className="tuner listen" aria-label="Listen for tempo">
      <header className="row between"><strong>👂 Listen for tempo</strong><button className="small" onClick={() => { cleanupRec(); stopCheck(); onClose(); }} aria-label="Close listen">✕</button></header>
      {disabled ? <p className="muted small">{disabled}</p> : <>
        {(st.kind === 'idle' || st.kind === 'error' || st.kind === 'done') && (
          <div className="listen-sources">
            <button onClick={() => void startMic()} disabled={!micAvailable()} title={micAvailable() ? undefined : 'The microphone works on the Mac only'}>🎙 Listen with the mic</button>
            <button onClick={() => fileInput.current?.click()}>📁 Open an audio file…</button>
            <input ref={fileInput} type="file" hidden accept="audio/*,.mp3,.m4a,.aac,.wav,.aif,.aiff,.flac,.ogg" aria-label="Audio file"
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void openFile(f); }} />
          </div>
        )}
        {st.kind === 'idle' && <p className="muted small">Play the song (you playing and singing, or the recording) for at least 20 seconds; the whole song shows whether the tempo moves. The click is off while listening. Nothing is saved: the sound is forgotten when you close this.</p>}
        {st.kind === 'recording' && <>
          <div className="listen-rec"><span className="rec-dot" aria-hidden="true" /> Listening… {fmt((now - st.since) / 1000)}
            <span className="listen-level" aria-hidden="true"><i style={{ width: `${Math.round(level * 100)}%` }} /></span></div>
          <div className="row"><button className="primary" onClick={stopMic}>■ Done</button><button onClick={cancelMic}>Cancel</button></div>
          <p className="muted small">{(now - st.since) / 1000 < 20 ? 'Keep playing: at least 20 seconds.' : 'Press Done at the end (or any time).'}</p>
        </>}
        {st.kind === 'working' && <p className="listen-working">{st.what}</p>}
        {st.kind === 'error' && <p className="error small">{st.message}</p>}
        {st.kind === 'done' && <Result res={st.res} bpm={bpm} source={st.source} checking={checking} onCheck={() => check(st.res)} onUse={b => { onUse(round(b)); logUsage('click', 'listen: use tempo'); }} />}
      </>}
    </section>
  );
}

function Result({ res, bpm, source, checking, onCheck, onUse }: { res: TempoResult; bpm: number; source: string; checking: boolean; onCheck: () => void; onUse: (b: number) => void }) {
  const r = Math.round(res.bpm);
  const moves = res.steady ? 'Steady' : `${res.endBpm > res.startBpm ? 'Speeds up' : 'Slows down'}: about ${Math.round(res.startBpm)} at the start → ${Math.round(res.endBpm)} at the end`;
  // Tempo over time, as a small line (overall tempo dashed).
  const W = 300; const H = 44;
  const ys = res.curve.map(c => c[1]);
  const lo = Math.min(res.bpm - 3, ...ys); const hi = Math.max(res.bpm + 3, ...ys);
  const px = (t: number) => (t / Math.max(1, res.seconds)) * W; const py = (b: number) => H - 4 - ((b - lo) / (hi - lo)) * (H - 8);
  return (
    <div className="listen-result">
      <div className="listen-bpm"><span className="tuner-note" data-testid="heard-bpm">{r}<small> BPM heard</small></span>
        <span className={`listen-clarity ${res.clarity}`}>{res.clarity === 'clear' ? 'clear beat' : res.clarity === 'fair' ? 'beat found' : 'faint beat: check it'}</span></div>
      <p className="small">{moves}. {r === bpm ? 'The song is already set to this.' : `The song is set to ${bpm}.`}</p>
      {res.curve.length > 2 && (
        <svg className="listen-curve" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Tempo over ${fmt(res.seconds)}: ${moves}`}>
          <line x1={0} x2={W} y1={py(res.bpm)} y2={py(res.bpm)} className="avg" />
          <polyline points={res.curve.map(c => `${px(c[0]).toFixed(1)},${py(c[1]).toFixed(1)}`).join(' ')} />
        </svg>
      )}
      <div className="row">
        <button className="primary" onClick={() => onUse(res.bpm)} disabled={r === bpm}>Use {r} BPM</button>
        {res.alternatives.map(a => <button key={a} className="small" onClick={() => onUse(a)} title={a < res.bpm ? 'Half time: count every other beat' : 'Double time: count the off-beats too'}>{a < res.bpm ? '½×' : '2×'} {Math.round(a)}</button>)}
        <button className={`small ${checking ? 'on' : ''}`} onClick={onCheck}>{checking ? '■ Stop' : '▶ Hear it with the click'}</button>
      </div>
      <p className="muted small">{res.beats.length} beats over {fmt(res.seconds)}{source === 'mic' ? ' from the mic' : ' from the file'}; playing starts at {res.firstBeat.toFixed(1)} s. "Hear it with the click" plays it back with a click on every beat found.</p>
    </div>
  );
}
