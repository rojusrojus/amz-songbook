import { useEffect, useRef, useState } from 'react';
import type { BarSheet } from '../../shared/bars';
import { alignChords, applyFixes, beatChroma, expectedChords, suggestFixes, type Alignment, type Fix } from '../../shared/chordAlign';
import type { BarTimeline } from '../../shared/playback';
import type { HeardWord, WordsStatus } from '../../shared/api';
import type { Language } from '../../shared/model';
import { applyWordFixes, matchWords, rowPlays, suggestWordFixes, timeToSongBeat, type WordFix } from '../../shared/wordAlign';
import { api, isDesktop } from '../api';
import { subscribe } from '../sync';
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
/** What the chord check needs from the stage. */
export interface ChordCheckProps {
  sheet: BarSheet; tl: BarTimeline; capo: number; canEdit: boolean; language: Language;
  onApply: (next: BarSheet) => void; onUndo: () => void; onShowRow: (rowIndex: number) => void;
}

export function Listen({ bpm, onUse, onClose, onBusy, disabled, chords }: {
  bpm: number; onUse: (bpm: number) => void; onClose: () => void;
  chords?: ChordCheckProps;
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
  const mono = useRef<{ x: Float32Array; sr: number } | null>(null);
  const player = useRef<{ ctx: AudioContext } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const stopCheck = () => { if (player.current) { void player.current.ctx.close().catch(() => undefined); player.current = null; } setChecking(false); };
  const cleanupRec = () => {
    const r = rec.current; if (!r) return;
    rec.current = null; cancelAnimationFrame(r.raf); clearTimeout(r.timer);
    if (r.mr.state !== 'inactive') { r.mr.onstop = null; r.mr.stop(); }
    releaseMic();
  };
  useEffect(() => () => { cleanupRec(); stopCheck(); audioBuf.current = null; mono.current = null; }, []);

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
      const d = downmix(chans, buf.sampleRate); mono.current = d;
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
      <header className="row between"><strong>👂 Listen: tempo and bars</strong><button className="small" onClick={() => { cleanupRec(); stopCheck(); onClose(); }} aria-label="Close listen">✕</button></header>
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
        {st.kind === 'done' && chords && mono.current && <ChordCheck key={`${st.source}-${st.res.seconds}`} res={st.res} bpm={bpm} audio={mono.current} {...chords} />}
        {st.kind === 'done' && chords && mono.current && audioBuf.current && isDesktop && <WordCheck key={`w-${st.source}-${st.res.seconds}`} res={st.res} bpm={bpm} audio={mono.current} buffer={audioBuf.current} {...chords} />}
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

/** The beats in the song's counting: every other one if we heard double time, midpoints added if half time. */
function songBeats(beats: number[], heardBpm: number, songBpm: number): number[][] {
  const r = heardBpm / songBpm;
  if (r > 1.6 && r < 2.5) return [beats.filter((_, i) => i % 2 === 0), beats.filter((_, i) => i % 2 === 1)];
  if (r > 0.4 && r < 0.65) { const out: number[] = []; beats.forEach((b, i) => { out.push(b); if (beats[i + 1] !== undefined) out.push((b + beats[i + 1]) / 2); }); return [out]; }
  return [beats];
}

/** Steps 1 and 2 together: the beats in the song's counting and the chords lined up with the written ones. */
function alignHeard(res: TempoResult, bpm: number, audio: { x: Float32Array; sr: number }, tl: BarTimeline) {
  const exp = expectedChords(tl);
  let best: { al: Alignment; exp: typeof exp; beats: number[]; chroma: Float64Array[] } | null = null;
  for (const beats of songBeats(res.beats, res.bpm, bpm)) {
    const chroma = beatChroma(audio.x, audio.sr, beats);
    const al = alignChords(exp, chroma); if (!al) continue;
    if (!best || al.score > best.al.score) best = { al, exp, beats, chroma };
  }
  return best;
}

const keyNote = (shift: number, capo: number) => {
  if (shift === ((capo % 12) + 12) % 12) return capo ? `in the key of your capo on fret ${capo}` : 'in the written key';
  const s = shift > 6 ? shift - 12 : shift;
  return `${Math.abs(s)} semitone${Math.abs(s) === 1 ? '' : 's'} ${s > 0 ? 'higher' : 'lower'} than written${capo ? ` (capo ${capo} counted in)` : ''}: another key or capo`;
};

/**
 * Step 2: line the chords heard up with the song's chords and suggest bar fixes (held bars, a bar too many,
 * a chord on another beat, a short bar). Accepted fixes go through the rhythm editor's undo.
 */
function ChordCheck({ res, bpm, audio, sheet, tl, capo, canEdit, onApply, onUndo, onShowRow }: ChordCheckProps & { res: TempoResult; bpm: number; audio: { x: Float32Array; sr: number } }) {
  const [out, setOut] = useState<{ al: Alignment; fixes: Fix[] } | null | 'none'>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [applied, setApplied] = useState(0);
  async function run() {
    setBusy(true); setApplied(0);
    await new Promise(r => setTimeout(r, 30));
    const t0 = performance.now();
    const h = alignHeard(res, bpm, audio, tl);
    const best = h ? { al: h.al, fixes: suggestFixes(sheet, tl, h.exp, h.al, h.chroma) } : null;
    logUsage('click', `listen: chords ${best ? `${Math.round(best.al.matched * 100)}% matched, ${best.fixes.length} fixes` : 'no match'}`, performance.now() - t0);
    setOut(best ?? 'none'); setPicked(new Set(best?.fixes.filter(f => f.op).map(f => f.id) ?? []));
    setBusy(false);
  }
  const label = (rowIndex: number) => {
    const r = tl.rows[rowIndex]; const sec = sheet.sections[r.section];
    return `${sec.name || 'Row'} · row ${r.row + 1}`;
  };
  const good = out && out !== 'none' && out.al.matched >= 0.6;
  const fixes = out && out !== 'none' ? out.fixes : [];
  const apply = () => {
    const chosen = fixes.filter(f => f.op && picked.has(f.id));
    if (!chosen.length) return;
    onApply(applyFixes(sheet, chosen, tl.bpb));
    setApplied(chosen.length); setOut(null);
    logUsage('click', `listen: applied ${chosen.length} fixes`);
  };
  return (
    <div className="chord-check">
      <div className="row between">
        <strong>Bars and chords</strong>
        <button className="small" onClick={() => void run()} disabled={busy}>{busy ? 'Comparing…' : out || applied ? '↻ Compare again' : '🎸 Compare with the song’s chords'}</button>
      </div>
      {!out && !applied && !busy && <p className="muted small">Finds where the chords you played change against where they are written: a chord held a bar longer, a bar too many, a chord on another beat, a short bar. Best with just you and the guitar, the whole song.</p>}
      {applied > 0 && <p className="small">✓ Applied {applied} fix{applied === 1 ? '' : 'es'}. <button className="link" onClick={() => { onUndo(); setApplied(0); }}>Undo</button></p>}
      {out === 'none' && <p className="error small">This song has too few chords to compare.</p>}
      {out && out !== 'none' && <>
        <p className="small">Chords matched on {Math.round(out.al.matched * 100)}% of the beats, {keyNote(out.al.shift, capo)}.</p>
        {!good && <p className="error small">They did not line up well enough to suggest fixes. Is it the same arrangement? Listening to just you and the guitar works best.</p>}
        {good && !fixes.length && <p className="small">✓ Every chord change came where it is written.</p>}
        {good && fixes.length > 0 && <>
          <ul className="fix-list">
            {fixes.map(f => (
              <li key={f.id} className={f.op ? '' : 'check'}>
                {f.op
                  ? <input type="checkbox" checked={picked.has(f.id)} aria-label={`${label(f.rowIndex)}: ${f.text}`} onChange={e => setPicked(p => { const n = new Set(p); if (e.target.checked) n.add(f.id); else n.delete(f.id); return n; })} />
                  : <span aria-hidden="true">⚠</span>}
                <button className="link" onClick={() => onShowRow(f.rowIndex)} title="Show this row">{label(f.rowIndex)}</button>
                <span>{f.text}{f.op && f.times > 1 ? ` (all ${f.times} times)` : ''}</span>
              </li>
            ))}
          </ul>
          {fixes.some(f => f.op) && <div className="row">
            <button className="primary" disabled={!canEdit || !picked.size} onClick={apply}>Apply {picked.size} fix{picked.size === 1 ? '' : 'es'}</button>
            {!canEdit && <span className="muted small">Locked: unlock editing to apply.</span>}
          </div>}
        </>}
      </>}
    </div>
  );
}

/** The recording as the speech model wants it: mono, 16 kHz. */
async function to16k(buf: AudioBuffer): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, Math.ceil(buf.duration * 16000), 16000);
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
  return (await ctx.startRendering()).getChannelData(0).slice();
}

/**
 * Step 3: the words sung, heard by a speech model on this Mac, placed in the bars they were sung in; suggests
 * moving words across bar lines (and into a pickup). The words heard are shown here only, never saved.
 */
function WordCheck({ res, bpm, audio, buffer, sheet, tl, canEdit, language, onApply, onUndo, onShowRow }: ChordCheckProps & { res: TempoResult; bpm: number; audio: { x: Float32Array; sr: number }; buffer: AudioBuffer }) {
  const [status, setStatus] = useState<WordsStatus | null>(null);
  const [phase, setPhase] = useState<{ kind: 'idle' } | { kind: 'download'; loaded: number; total: number } | { kind: 'listening'; since: number; seconds: number } | { kind: 'error'; message: string }>({ kind: 'idle' });
  const [out, setOut] = useState<{ heard: HeardWord[]; written: number; matched: number; fixes: WordFix[]; barFixes: number } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [applied, setApplied] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => { void api.wordsStatus().then(setStatus).catch(() => setStatus(null)); }, []);
  useEffect(() => subscribe(e => {
    if (e.type !== 'words') return;
    if (e.stage === 'download') setPhase({ kind: 'download', loaded: e.loadedMb, total: e.totalMb });
    else setPhase(p => (p.kind === 'listening' ? p : { kind: 'listening', since: performance.now(), seconds: e.seconds }));
  }), []);
  useEffect(() => { if (phase.kind !== 'listening') return; const t = setInterval(() => setTick(x => x + 1), 500); return () => clearInterval(t); }, [phase.kind]);

  async function run() {
    setOut(null); setApplied(0); setPhase(status?.ready ? { kind: 'listening', since: performance.now(), seconds: buffer.duration } : { kind: 'download', loaded: 0, total: status?.sizeMb ?? 260 });
    try {
      const t0 = performance.now();
      const heard = await api.transcribeWords(await to16k(buffer), language);
      setStatus(s => (s ? { ...s, ready: true } : s));
      const h = alignHeard(res, bpm, audio, tl);
      if (!h) throw new Error('The beat and chords could not be lined up with the song, so the words cannot be placed.');
      const plays = rowPlays(tl);
      const matched = matchWords(plays, heard, t => timeToSongBeat(t, h.beats, h.al, h.exp), tl.bpb);
      const fixes = suggestWordFixes(sheet, tl, plays, matched);
      const written = plays.reduce((n, p) => n + p.words.length, 0);
      const barFixes = suggestFixes(sheet, tl, h.exp, h.al, h.chroma).filter(f => f.op).length;
      setOut({ heard, written, matched: matched.length, fixes, barFixes });
      setPicked(new Set(fixes.filter(f => f.ops).map(f => f.id)));
      setPhase({ kind: 'idle' });
      logUsage('click', `listen: words ${matched.length}/${written} matched, ${fixes.length} fixes`, performance.now() - t0);
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message.replace(/^Error invoking remote method 'api': (Error: )?/, '') : String(e) });
    }
  }
  const label = (rowIndex: number) => { const r = tl.rows[rowIndex]; return `${sheet.sections[r.section].name || 'Row'} · row ${r.row + 1}`; };
  const share = out && out.written ? out.matched / out.written : 0;
  const apply = () => {
    const chosen = (out?.fixes ?? []).filter(f => f.ops && picked.has(f.id));
    if (!chosen.length) return;
    onApply(applyWordFixes(sheet, chosen)); setApplied(chosen.length); setOut(null);
    logUsage('click', `listen: applied ${chosen.length} word fixes`);
  };
  const busy = phase.kind === 'download' || phase.kind === 'listening';
  void tick;
  return (
    <div className="chord-check word-check">
      <div className="row between">
        <strong>Words</strong>
        <button className="small" onClick={() => void run()} disabled={busy || !status}>
          {busy ? 'Listening…' : out || applied ? '↻ Check again' : status && !status.ready ? `⤓ Get the speech model (${status.sizeMb} MB) and check the words` : '🎤 Check the words'}
        </button>
      </div>
      {!out && !applied && !busy && phase.kind !== 'error' && <p className="muted small">
        Hears the words you sang and finds the bar each was sung in: words in the bar before or after, or a pickup before the row. {status && !status.ready ? `The first time, the speech model (${status.model}, about ${status.sizeMb} MB) is downloaded once from Hugging Face. ` : ''}Your recording stays on this Mac; the words heard are not saved. Song language: {language}.
      </p>}
      {phase.kind === 'download' && <div className="small">Getting the speech model… {phase.loaded} of ~{phase.total} MB
        <span className="listen-level" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.round((phase.loaded / Math.max(1, phase.total)) * 100))}%` }} /></span></div>}
      {phase.kind === 'listening' && <p className="small">Listening to the words… {Math.round((performance.now() - phase.since) / 1000)} s (a song takes about {Math.max(10, Math.round(phase.seconds * 0.4))} s)</p>}
      {phase.kind === 'error' && <p className="error small">{phase.message}</p>}
      {applied > 0 && <p className="small">✓ Moved the words in {applied} row{applied === 1 ? '' : 's'}. <button className="link" onClick={() => { onUndo(); setApplied(0); }}>Undo</button></p>}
      {out && <>
        <p className="small">Heard {out.matched} of the song’s {out.written} words ({Math.round(share * 100)}%).</p>
        {out.barFixes > 0 && <p className="small muted">The bar check above has fixes: apply those first, then check the words again, so the words land in the right bars.</p>}
        {share < 0.3 && <p className="error small">Too few words recognised to place them. Is the singing clear over the guitar, and is the song’s language right ({language})?</p>}
        {share >= 0.3 && !out.fixes.length && <p className="small">✓ Every word heard was sung in the bar it is written in.</p>}
        {share >= 0.3 && out.fixes.length > 0 && <>
          <ul className="fix-list">
            {out.fixes.map(f => (
              <li key={f.id} className={f.ops ? '' : 'check'}>
                {f.ops
                  ? <input type="checkbox" checked={picked.has(f.id)} aria-label={`${label(f.rowIndex)}: ${f.text}`} onChange={e => setPicked(p => { const n = new Set(p); if (e.target.checked) n.add(f.id); else n.delete(f.id); return n; })} />
                  : <span aria-hidden="true">⚠</span>}
                <button className="link" onClick={() => onShowRow(f.rowIndex)} title="Show this row">{label(f.rowIndex)}</button>
                <span>{f.text}{f.ops && f.times > 1 ? ` (all ${f.times} times)` : ''}</span>
              </li>
            ))}
          </ul>
          {out.fixes.some(f => f.ops) && <div className="row">
            <button className="primary" disabled={!canEdit || !picked.size} onClick={apply}>Move the words in {picked.size} row{picked.size === 1 ? '' : 's'}</button>
            {!canEdit && <span className="muted small">Locked: unlock editing to apply.</span>}
          </div>}
        </>}
        <details className="small"><summary>What it heard</summary><p className="heard-text">{out.heard.map(w => w.text).join(' ')}</p></details>
      </>}
    </div>
  );
}
