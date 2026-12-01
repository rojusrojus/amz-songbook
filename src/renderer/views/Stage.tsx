import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseChordPro } from '../../shared/chordpro';
import { displayChord } from '../../shared/chords';
import type { SongMeta } from '../../shared/model';
import { localStamp } from '../../shared/takes';
import { beatsPerBar, buildTimeline, learnedTiming, lineBars as defaultLineBars, locate, segmentFills, tapTempo } from '../../shared/timing';
import { voicingFor } from '../../shared/voicings';
import { api, isDesktop } from '../api';
import { useApp } from '../App';
import { ChordDiagram } from '../components/ChordDiagram';
import { SheetLine } from '../components/SheetLine';
import { useTicker, useWakeLock } from '../stage/useTicker';
import { audio, Metronome } from '../stage/metronome';
import { Checklist } from './Checklist';
import { TakeDialog } from './TakeDialog';

type Phase = 'stopped' | 'counting' | 'playing';

export function Stage({ slug }: { slug: string }) {
  const { settings, update, go } = useApp();
  const [meta, setMeta] = useState<SongMeta | null>(null);
  const [cho, setCho] = useState('');
  const [error, setError] = useState('');
  const [beat, setBeat] = useState(0); // song position in beats
  const [phase, setPhase] = useState<Phase>('stopped');
  const [countLeft, setCountLeft] = useState(0);
  const [auto, setAuto] = useState(true); // auto-advance with the tempo, or manual (pedal) mode
  const [trim, setTrim] = useState(1);
  const [controls, setControls] = useState(true);
  const [panel, setPanel] = useState<'none' | 'checklist'>('none');
  const [more, setMore] = useState(false);
  const [take, setTake] = useState<{ start: string; t0: number } | null>(null);
  const [finished, setFinished] = useState<{ start: string; durationSec: number } | null>(null);
  const taps = useRef<number[]>([]);
  const hideTimer = useRef<number>(0);
  const saveTimer = useRef<number>(0);
  // One clock for lyrics and metronome: beat `clock.beat` happened at performance time `clock.perf`.
  const clock = useRef({ perf: 0, beat: 0 });
  const countTo = useRef<number | null>(null); // song beat the count-in leads into
  const metro = useRef<Metronome | null>(null);
  metro.current ??= new Metronome();
  const rateRef = useRef(1);
  // Learn timing: the singer presses → (or the pedal) as each line starts; we measure how long each line really took.
  const learn = useRef<{ on: boolean; index: number; start: number; measured: Map<string, number> }>({ on: false, index: 0, start: 0, measured: new Map() });
  const [learning, setLearning] = useState(false);
  const [learnMsg, setLearnMsg] = useState('');

  useEffect(() => { api.getSong(slug).then(s => { setMeta(s.meta); setCho(s.cho); }).catch(e => setError(String(e))); }, [slug]);

  const sheet = useMemo(() => parseChordPro(cho), [cho]);
  const timeline = useMemo(() => (meta ? buildTimeline(sheet.sections, meta) : []), [sheet, meta?.timeSignature, meta?.barOverrides, meta?.restOverrides]);
  const totalBeats = timeline.length ? timeline[timeline.length - 1].startBeat + timeline[timeline.length - 1].beats : 0;
  const bpb = meta ? beatsPerBar(meta.timeSignature) : 4;
  /** Notes (text before the song, instructions) shown above the timed line they come before; they take no time. */
  const notes = useMemo(() => {
    const before: string[][] = []; let pending: string[] = []; let i = 0;
    for (const s of sheet.sections) for (const l of s.lines) {
      if (l.kind === 'comment') pending.push(l.text);
      else { before[i++] = pending; pending = []; }
    }
    return { before, after: pending };
  }, [sheet]);
  const Notes = ({ i }: { i: number }) => (notes.before[i]?.length ? <div className="stage-notes">{notes.before[i].map((n, k) => <p key={k}>{n}</p>)}</div> : null);
  const { index, beatInLine } = locate(timeline, beat);
  const cur = timeline[index];

  /** Save song settings changed on stage (BPM, transpose, bar overrides), lightly debounced. */
  const changeMeta = useCallback((patch: Partial<SongMeta>) => {
    setMeta(m => {
      if (!m) return m;
      const next = { ...m, ...patch };
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void api.saveSong(next, null).catch(e => setError(String(e))), 500);
      return next;
    });
  }, []);

  rateRef.current = meta ? (meta.bpm * trim) / 60 : 1;
  metro.current.muted = !settings.click;
  metro.current.volume = settings.clickVolume ?? 0.6;

  const rawBeat = () => clock.current.beat + ((performance.now() - clock.current.perf) / 1000) * rateRef.current;
  /** Restart the clock at song beat `at` now (after play, a jump, or a tempo change). */
  function anchor(at: number) {
    clock.current = { perf: performance.now(), beat: at };
    const a = audio();
    if (a) metro.current!.setAnchor(a.currentTime, at, rateRef.current, bpb);
  }

  // ---- tempo engine ----
  useTicker(phase !== 'stopped', () => {
    const b = rawBeat();
    if (countTo.current !== null) {
      if (b < countTo.current) { setCountLeft(countTo.current - b); return; }
      countTo.current = null; setCountLeft(0); setPhase('playing');
    }
    if (learn.current.on) {
      // The line fills at the tempo, then waits for the next press (that wait is the vocal pause we are measuring).
      const t = timeline[learn.current.index];
      if (t) setBeat(t.startBeat + Math.max(0, Math.min(b - learn.current.start, t.singBeats - 0.001)));
      return;
    }
    if (!auto) return; // manual (pedal) mode: lines move only by keys; the metronome keeps time
    if (b >= totalBeats) { setBeat(Math.max(0, totalBeats - 0.0001)); stop(); } else setBeat(b);
  });
  useEffect(() => () => metro.current?.stop(), []);

  // ---- visual metronome: the frame flashes on every beat, stronger on beat 1 (same clock as the click) ----
  const flashRef = useRef<HTMLDivElement>(null);
  const bpbRef = useRef(bpb); bpbRef.current = bpb;
  const running = phase !== 'stopped'; // count-in and playing: one continuous flash loop
  useEffect(() => {
    const el = flashRef.current;
    if (!el) return;
    if (!running || !settings.flash) { el.style.opacity = '0'; return; }
    let raf = 0;
    const loop = () => {
      const raw = rawBeat();
      const beatNo = Math.floor(raw + 1e-6);
      const into = raw - beatNo; // 0 right on the beat
      const down = ((beatNo % bpbRef.current) + bpbRef.current) % bpbRef.current === 0;
      const a = Math.max(0, 1 - into / 0.25);
      el.classList.toggle('down', down);
      el.style.opacity = String(a * a * (down ? 1 : 0.6));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); el.style.opacity = '0'; };
  }, [running, settings.flash]);

  useWakeLock(phase !== 'stopped', on => { if (isDesktop) void api.setPlaying(on); });

  function startTake() { setTake({ start: localStamp(), t0: performance.now() }); }
  function endTake() {
    if (!take) return;
    setFinished({ start: take.start, durationSec: Math.round((performance.now() - take.t0) / 1000) });
    setTake(null);
  }

  /** Play from the start of the current line (or the top, at the end), after a one-bar count-in. */
  function play() {
    if (!timeline.length) return;
    const from = beat >= totalBeats - 0.01 ? 0 : (cur?.startBeat ?? 0);
    setBeat(from);
    if (settings.autoTake && from === 0 && !take) startTake();
    audio(); // unlock audio on this click
    if (settings.countIn) { countTo.current = from; anchor(from - bpb); setCountLeft(bpb); setPhase('counting'); }
    else { countTo.current = null; anchor(from); setPhase('playing'); }
    metro.current!.start();
  }
  function stop() { metro.current?.stop(); countTo.current = null; setPhase('stopped'); setCountLeft(0); if (learn.current.on) finishLearn(); }

  function startLearn() {
    if (!timeline.length) return;
    stop(); setMore(false);
    learn.current = { on: true, index: 0, start: 0, measured: new Map() };
    setLearning(true); setLearnMsg('');
    setBeat(0);
    // Same as Play from the top; the song's first line starts after the count-in.
    audio();
    if (settings.countIn) { countTo.current = 0; anchor(-bpb); setCountLeft(bpb); setPhase('counting'); } else { countTo.current = null; anchor(0); setPhase('playing'); }
    metro.current!.start();
  }
  function learnNext() {
    const L = learn.current; const t = timeline[L.index];
    if (!t || countTo.current !== null) return;
    const now = rawBeat();
    L.measured.set(t.line.id, now - L.start);
    L.start = now; L.index++;
    if (L.index >= timeline.length) { stop(); return; }
    setBeat(timeline[L.index].startBeat);
  }
  function finishLearn() {
    const L = learn.current; L.on = false; setLearning(false);
    if (!meta || !L.measured.size) { setLearnMsg('Nothing learned: press → as each line starts.'); return; }
    const bars = { ...meta.barOverrides }; const rests = { ...(meta.restOverrides ?? {}) };
    for (const t of timeline) {
      const m = L.measured.get(t.line.id); if (m === undefined) continue;
      const def = defaultLineBars(t.line, {});
      const r = learnedTiming(def, m, bpb);
      if (r.bars === def) delete bars[t.line.id]; else bars[t.line.id] = r.bars;
      if (r.rest) rests[t.line.id] = r.rest; else delete rests[t.line.id];
    }
    changeMeta({ barOverrides: bars, restOverrides: rests });
    const paused = [...L.measured.keys()].filter(id => rests[id]).length;
    setLearnMsg(`Learned the timing of ${L.measured.size} line${L.measured.size > 1 ? 's' : ''}${paused ? ` (${paused} with a vocal pause)` : ''}. Press Play to try it.`);
    setBeat(0);
  }
  const toggle = () => (phase === 'stopped' ? play() : stop());
  const goLine = (i: number) => {
    const t = timeline[Math.max(0, Math.min(timeline.length - 1, i))];
    if (!t) return;
    setBeat(t.startBeat);
    if (phase !== 'stopped' && auto) { countTo.current = null; setCountLeft(0); setPhase('playing'); anchor(t.startBeat); }
  };
  const restart = () => { stop(); setBeat(0); };
  const fullscreen = () => { if (isDesktop) void api.toggleFullscreen(); else if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => undefined); };
  /** Change tempo without a jump: keep the current position, continue at the new rate. */
  function retime(newRate: number) {
    if (phase === 'stopped') { rateRef.current = newRate; return; }
    const b = rawBeat(); rateRef.current = newRate; anchor(b);
  }
  const setBpm = (bpm: number) => {
    const v = Math.max(30, Math.min(240, Math.round(bpm)));
    retime((v * trim) / 60); changeMeta({ bpm: v });
  };
  const setSpeed = (t: number) => { if (meta) retime((meta.bpm * t) / 60); setTrim(t); };
  const transpose = (d: number) => meta && changeMeta({ transpose: meta.transpose + d });
  const lineBars = (d: number) => {
    if (!meta || !cur) return;
    const start = cur.startBeat;
    changeMeta({ barOverrides: { ...meta.barOverrides, [cur.line.id]: Math.max(1, Math.min(16, cur.bars + d)) } });
    setBeat(start);
    if (phase !== 'stopped' && auto) anchor(start);
  };
  const lineRest = (d: number) => {
    if (!meta || !cur) return;
    changeMeta({ restOverrides: { ...(meta.restOverrides ?? {}), [cur.line.id]: Math.max(0, Math.min(16, cur.rest + d)) } });
    setBeat(cur.startBeat);
    if (phase !== 'stopped' && auto) anchor(cur.startBeat);
  };
  const toggleClick = () => void update({ click: !settings.click });
  const tap = () => {
    const now = performance.now();
    taps.current = [...taps.current.filter(t => now - t < 4000), now];
    const bpm = tapTempo(taps.current);
    if (bpm) setBpm(bpm);
  };

  // ---- keys and pedals (page turners send arrows, PageUp/PageDown or Space) ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (finished || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      const k = e.key;
      const handled = true;
      if (k === ' ' || k === 'Spacebar') toggle();
      else if ((k === 'ArrowRight' || k === 'PageDown') && learn.current.on) learnNext();
      else if (k === 'ArrowRight' || k === 'PageDown') goLine(index + 1);
      else if (k === 'ArrowLeft' || k === 'PageUp') goLine(beatInLine > bpb && phase === 'playing' && auto ? index : index - 1);
      else if (k === 'ArrowUp') meta && setBpm(meta.bpm + 1);
      else if (k === 'ArrowDown') meta && setBpm(meta.bpm - 1);
      else if (k === 'r' || k === 'R') restart();
      else if (k === 'f' || k === 'F') fullscreen();
      else if (k === 'm' || k === 'M') toggleClick();
      else if (k === '+' || k === '=') transpose(1);
      else if (k === '-' || k === '_') transpose(-1);
      else if (k === 'Escape') { stop(); setControls(true); return; }
      else return;
      if (handled) { e.preventDefault(); poke(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- controls hide while playing; any move or tap shows them ----
  const poke = useCallback(() => {
    setControls(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControls(false), 2500);
  }, []);
  useEffect(() => { if (phase === 'stopped') { window.clearTimeout(hideTimer.current); setControls(true); } else poke(); }, [phase]);

  // ---- scroll mode: hold the current line at one third of the height ----
  const viewport = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // 4-line page mode: shrink the text (never grow past the chosen size) until the page fits.
  const pageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ w: 1000, h: 600 });
  useEffect(() => {
    const el = bodyRef.current; if (!el) return;
    const measure = () => {
      const panel = el.querySelector<HTMLElement>('.chord-panel');
      setArea({ w: Math.max(200, el.clientWidth - (panel?.offsetWidth ?? 0)), h: el.clientHeight });
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, [meta !== null, settings.showDiagrams]);
  // Responsive text: the size follows the lyric area (about 36 characters per line, at least ~6 lines high);
  // the Text slider scales it (64 = 100%).
  const autoSize = Math.min(area.w * 0.9 / 18, area.h / 6.5);
  const scale = settings.fontSize / 64;
  // The chord panel scales with the window too.
  const panelW = Math.round(Math.min(340, Math.max(150, window.innerWidth * 0.16)));
  const fs = Math.max(16, Math.round(autoSize * scale));
  const [fit, setFit] = useState<{ key: string; size: number } | null>(null);
  // Scroll mode moves all the time: each frame the lyrics glide toward where the playhead is
  // (between the active line and the next, by the beat), so the active line stays at the same height
  // while it zooms in. Jumps (keys, pedal, section buttons) glide too.
  const pos = useRef({ index: 0, frac: 0, playing: false });
  pos.current = { index, frac: phase === 'playing' && auto && cur ? Math.min(1, beatInLine / cur.beats) : 0, playing: phase === 'playing' && auto };
  useEffect(() => {
    if (settings.stageMode !== 'scroll') return;
    let raf = 0; let y: number | null = null; let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const vp = viewport.current; const sc = scrollerRef.current;
      const el = lineRefs.current[pos.current.index]; const nx = lineRefs.current[pos.current.index + 1];
      if (vp && sc && el) {
        // Hold the middle of the playhead's line about a third of the way down.
        const mid = (e: HTMLElement) => e.offsetTop + e.offsetHeight / 2;
        const target = mid(el) + (nx ? (mid(nx) - mid(el)) * pos.current.frac : 0) - vp.clientHeight * 0.36;
        y = y === null ? target : y + (target - y) * Math.min(1, dt * (pos.current.playing ? 14 : 7));
        sc.style.transform = `translateY(${-y}px)`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [settings.stageMode, meta !== null, timeline.length]);

  useLayoutEffect(() => {
    const el = pageRef.current;
    if (!el || settings.stageMode !== 'page' || settings.pageLines !== 4) return;
    const key = el.dataset.fit!;
    const current = fit?.key === key ? fit.size : fs;
    const slots = el.querySelectorAll<HTMLElement>('.page-slot');
    if (!slots.length) return;
    const top = el.getBoundingClientRect().top;
    const used = slots[slots.length - 1].getBoundingClientRect().bottom - top;
    // Leave room for the next-page preview line at the bottom.
    const over = (used + current * 0.9) / el.clientHeight;
    if (over > 1.01 && current > 20) setFit({ key, size: Math.max(20, Math.floor(current / over)) });
    else if (fit?.key !== key) setFit({ key, size: current });
  });

  if (error) return <main className="page"><p className="error">{error}</p><button onClick={() => go({ name: 'library' })}>← Library</button></main>;
  if (!meta) return <main className="stage"><p className="muted">Loading…</p></main>;

  const fillsFor = (i: number) => (i === index && auto && settings.fill && phase !== 'stopped' ? segmentFills(timeline[i], phase === 'counting' ? 0 : beatInLine) : undefined);
  const stateOf = (i: number) => (i < index ? 'past' : i === index ? 'current' : i === index + 1 ? 'next' : 'future');

  // Chords: current (at the playhead) and next.
  const events = timeline.flatMap(t => t.segmentBeats.flatMap((b, si) => {
    const seg = t.line.kind === 'lyric' ? t.line.segments[si] : null;
    return b !== null && seg?.chord ? [{ beat: t.startBeat + b, chord: seg.chord }] : [];
  }));
  const at = auto ? beat : (cur?.startBeat ?? 0) + 0.0001;
  const ci = events.reduce((acc, e, i) => (e.beat <= at ? i : acc), -1);
  const curChord = events[Math.max(0, ci)]?.chord; const nextChord = events[ci + 1]?.chord;
  const show = (c?: string) => (c ? displayChord(c, meta.transpose, meta.simplify) : '');
  const vctx = { tuning: meta.tuning, chordsAreShapes: meta.chordsAreShapes, defines: sheet.defines };
  const sectionStarts = sheet.sections.map((s, si) => ({ name: s.name || `Part ${si + 1}`, i: timeline.findIndex(t => t.section === si) })).filter(s => s.i >= 0);

  return (
    <main className={`stage ${controls ? '' : 'hide-controls'}`} onMouseMove={poke} onPointerDown={poke}>
      <header className="stage-top controls">
        <button onClick={() => { stop(); go({ name: 'library' }); }}>← Library</button>
        <div className="title"><strong>{meta.title}</strong> <span className="muted">{meta.artist}</span>
          <span className="muted small"> · {meta.tuning !== 'E A D G B E' ? `${meta.tuning} · ` : ''}{meta.capo ? `capo ${meta.capo}` : 'no capo'}</span></div>
        <nav className="sections" aria-label="Jump to section">
          {sectionStarts.map(s => <button key={s.i} className={timeline[index]?.section === timeline[s.i].section ? 'chip on' : 'chip'} onClick={() => goLine(s.i)}>{s.name}</button>)}
        </nav>
      </header>

      <div className="stage-body" ref={bodyRef}>
        {!timeline.length ? (
          <div className="empty-stage">
            <h2>No chord sheet for “{meta.title}” yet</h2>
            <p className="muted">Find the chords (Library → search), copy the sheet, then paste it here. Play starts once the song has lines.</p>
            <button className="primary" onClick={() => go({ name: 'edit', slug })}>+ Add the chord sheet</button>
          </div>
        ) : settings.stageMode === 'scroll' ? (
          <div className="viewport" ref={viewport}>
            <div className="scroller" ref={scrollerRef} style={{ fontSize: fs }}>
              {timeline.map((t, i) => (<Fragment key={t.line.id}>
                <Notes i={i} />
                <div ref={el => { lineRefs.current[i] = el; }} className={`stage-line ${stateOf(i)}`} onClick={() => goLine(i)}>
                  {(i === 0 || timeline[i - 1].section !== t.section) && sheet.sections[t.section].name && <div className="section-label">{sheet.sections[t.section].name}</div>}
                  <SheetLine line={t.line} transpose={meta.transpose} simplify={meta.simplify} showChords={settings.showChords} fills={fillsFor(i)} state={stateOf(i)} />
                </div>
              </Fragment>))}
              {notes.after.length > 0 && <div className="stage-notes">{notes.after.map((n, k) => <p key={k}>{n}</p>)}</div>}
              <div className="end-space" />
            </div>
          </div>
        ) : (
          settings.pageLines === 4 ? (() => {
            // A still page of 4 lines: the highlight moves down; the page turns after its last line.
            const first = index - (index % 4);
            const fitKey = `${first}|${fs}|${settings.showChords}|${meta.transpose}|${area.w}x${area.h}`;
            const size = fit?.key === fitKey ? fit.size : fs;
            const page = timeline.slice(first, first + 4);
            const following = timeline[first + 4];
            return (
              <div className="page-mode page-four" aria-live="polite" ref={pageRef} data-fit={fitKey}>
                {page.map((t, k) => {
                  const i = first + k;
                  const label = (i === 0 || timeline[i - 1].section !== t.section) && sheet.sections[t.section].name;
                  return (
                    <div key={t.line.id} className={`page-slot ${stateOf(i)}`} style={{ fontSize: size }} onClick={() => goLine(i)}>
                      <Notes i={i} />
                      {label && <div className="section-label">{label}</div>}
                      <SheetLine line={t.line} transpose={meta.transpose} simplify={meta.simplify} showChords={settings.showChords} fills={fillsFor(i)} state={stateOf(i)} />
                    </div>
                  );
                })}
                {following && index === first + page.length - 1 && (
                  <div className="page-turn" style={{ fontSize: size * 0.45 }}>
                    <span className="muted">next page ›</span>
                    <SheetLine line={following.line} transpose={meta.transpose} simplify={meta.simplify} showChords={settings.showChords} state="next" />
                  </div>
                )}
              </div>
            );
          })() : (
          <div className="page-mode page-two" aria-live="polite">
            {cur && <>
              <div style={{ fontSize: fs }}><Notes i={index} /></div>
              <div className="section-label">{sheet.sections[cur.section].name || '\u00a0'}</div>
              <div className="page-current" style={{ fontSize: fs * 1.25 }}>
                <SheetLine line={cur.line} transpose={meta.transpose} simplify={meta.simplify} showChords={settings.showChords} fills={fillsFor(index)} state="current" />
              </div>
              {timeline[index + 1] && (
                <div className="page-next" style={{ fontSize: fs * 0.6 }}>
                  <SheetLine line={timeline[index + 1].line} transpose={meta.transpose} simplify={meta.simplify} showChords={settings.showChords} state="next" />
                </div>
              )}
            </>}
          </div>
          )
        )}

        {settings.showDiagrams && curChord && (
          <aside className="chord-panel" aria-label="Chord diagrams" style={{ width: panelW }}>
            <ChordDiagram name={show(curChord)} shape={voicingFor(show(curChord), vctx)} size={Math.round(panelW * 0.8)} capo={meta.capo} />
            {nextChord && <div className="next-chord"><span className="muted small">next</span><ChordDiagram name={show(nextChord)} shape={voicingFor(show(nextChord), vctx)} size={Math.round(panelW * 0.5)} /></div>}
          </aside>
        )}

        <div className="beat-flash" ref={flashRef} aria-hidden="true" />
        {learning && <div className="learn-banner" role="status">Learning timing: play along and press → (or the pedal) as each line starts. Stop saves it.</div>}
        {!learning && learnMsg && <div className="learn-banner done" role="status">{learnMsg} <button className="small" onClick={() => setLearnMsg('')}>OK</button></div>}
        {phase === 'counting' && <div className="count-in" aria-live="assertive">{Math.max(1, bpb - Math.ceil(countLeft) + 1)}</div>}
        {panel === 'checklist' && <div className="overlay-panel"><Checklist tuning={meta.tuning} onClose={() => setPanel('none')} /></div>}
      </div>

      <footer className="stage-bottom controls">
        {more && (
          <div className="more-panel" role="group" aria-label="More controls">
            <label className="toggle" title="Lines move with the tempo; off: move them yourself with → / the pedal"><input type="checkbox" checked={auto} onChange={e => { setAuto(e.target.checked); stop(); }} /> Auto-scroll</label>
            <label className="toggle" title="Karaoke highlight across the active line"><input type="checkbox" checked={settings.fill} onChange={e => void update({ fill: e.target.checked })} /> Lyrics fill</label>
            <button onClick={tap}>Tap tempo</button>
            <button className={settings.flash ? 'on' : ''} aria-pressed={settings.flash} onClick={() => void update({ flash: !settings.flash })}>Beat flash</button>
            {settings.click && <label className="trim" title="Metronome volume">Vol<input type="range" min={0.05} max={1} step={0.05} value={settings.clickVolume ?? 0.6} onChange={e => void update({ clickVolume: Number(e.target.value) })} aria-label="Metronome volume" /></label>}
            <label className="trim">Speed {Math.round(trim * 100)}%<input type="range" min={0.9} max={1.1} step={0.01} value={trim} onChange={e => setSpeed(Number(e.target.value))} aria-label="Speed" /></label>
            <span className="stepper" title="Transpose (− / +)"><button onClick={() => transpose(-1)} aria-label="Transpose down">♭</button><output>Key {meta.transpose > 0 ? '+' : ''}{meta.transpose}</output><button onClick={() => transpose(1)} aria-label="Transpose up">♯</button></span>
            {cur && <span className="stepper" title="Bars for this line"><button onClick={() => lineBars(-1)} aria-label="This line is shorter">−</button><output>{cur.bars} bar{cur.bars > 1 ? 's' : ''}</output><button onClick={() => lineBars(1)} aria-label="This line is longer">+</button></span>}
            {cur && <span className="stepper" title="Vocal pause after this line (bars)"><button onClick={() => lineRest(-1)} aria-label="Shorter pause after this line">−</button><output>rest {cur.rest}</output><button onClick={() => lineRest(1)} aria-label="Longer pause after this line">+</button></span>}
            <button className={learning ? 'on' : ''} onClick={() => (learning ? stop() : startLearn())}>{learning ? 'Stop learning' : 'Learn timing'}</button>
            <button onClick={() => void update({ stageMode: settings.stageMode === 'scroll' ? 'page' : 'scroll' })}>{settings.stageMode === 'scroll' ? 'Page mode' : 'Scroll mode'}</button>
            {settings.stageMode === 'page' && <button onClick={() => void update({ pageLines: settings.pageLines === 2 ? 4 : 2 })}>{settings.pageLines} lines</button>}
            <label className="trim">Text {Math.round(scale * 100)}%<input type="range" min={32} max={128} step={4} value={settings.fontSize} onChange={e => void update({ fontSize: Number(e.target.value) })} aria-label="Text size" /></label>
            <button onClick={() => void update({ showDiagrams: !settings.showDiagrams })}>{settings.showDiagrams ? 'Hide' : 'Show'} diagrams</button>
            <button onClick={() => setPanel(p => (p === 'checklist' ? 'none' : 'checklist'))}>Checklist</button>
            <button onClick={() => void update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? 'Light' : 'Dark'}</button>
            <button onClick={fullscreen} title="Fullscreen (F)">⛶ Fullscreen</button>
          </div>
        )}
        <div className="main-row">
          <button className="play" disabled={!timeline.length} onClick={toggle} aria-label={phase === 'stopped' ? 'Play' : 'Pause'}>{phase === 'stopped' ? '▶' : '❚❚'}</button>
          <button onClick={restart} title="Restart (R)" aria-label="Restart">⟲</button>
          <button onClick={() => goLine(index - 1)} aria-label="Previous line">◀</button>
          <button onClick={() => goLine(index + 1)} aria-label="Next line">▶▏</button>
          <span className="beats" aria-hidden="true">{Array.from({ length: bpb }, (_, b) => <i key={b} className={(phase === 'counting' ? bpb - Math.ceil(countLeft) === b : phase === 'playing' && Math.floor((auto ? beatInLine : rawBeat()) % bpb) === b) ? 'on' : ''} />)}</span>
          <span className="stepper" title="Tempo (↑/↓)"><button onClick={() => setBpm(meta.bpm - 1)} aria-label="Slower">−</button><output>{meta.bpm}<small> BPM</small></output><button onClick={() => setBpm(meta.bpm + 1)} aria-label="Faster">+</button></span>
          <button className={settings.click ? 'on' : ''} onClick={toggleClick} aria-pressed={settings.click} title="Metronome (M)">{settings.click ? '🔊' : '🔇'}<span className="label"> Metronome</span></button>
          {take ? <button className="rec on" onClick={endTake}>●<span className="label"> End take</span></button> : <button className="rec" onClick={startTake} aria-label="New take">●<span className="label"> New take</span></button>}
          <button className={`more-btn ${more ? 'on' : ''}`} onClick={() => setMore(m => !m)} aria-expanded={more}>More {more ? '▾' : '▴'}</button>
        </div>
      </footer>

      {finished && <TakeDialog slug={slug} meta={meta} finished={finished} onDone={() => setFinished(null)} />}
    </main>
  );
}

