import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TunerStrip } from '../tuner/Tuner';
import { micAvailable } from '../tuner/mic';
import { useLiveTune } from '../tuner/useLiveTune';
import { isBeforeStart, isPlayed, loadBarSheet, serializeBarSheet, type BarSheet } from '../../shared/bars';
import { displayChord, transposeChord } from '../../shared/chords';
import type { SongMeta } from '../../shared/model';
import { buildBarTimeline, chordEventsAround, loopFromBars, locateBeat, type BarRef, pickupFill, rowFills, rowStart, stopBeat } from '../../shared/playback';
import { History, setRowPlay, setRowStart, setRowStop } from '../../shared/rhythmOps';
import { RowMenu } from '../components/RowMenu';
import { drumPlan, soundingChord, bassNote, guitar2Ctx, guitar2Name, guitar2Shape, grooveFor, hasParts, INSTRUMENTS, type Instrument, type SongParts } from '../../shared/parts';
import type { ChordEvent } from '../../shared/playback';
import { localStamp } from '../../shared/takes';
import { beatsPerBar, tapTempo } from '../../shared/timing';
import { shapeAt, shapeForEvent, setShapePref, shapeCtx, stepShape, spotShapeStepper, shapesOffReason } from '../stage/shapes';
import { chooseShape, shapeChoices } from '../../shared/shapes';
import { api, isDesktop } from '../api';
import { macNow, macTimeOf, subscribe, thisDevice, useSyncRole } from '../sync';
import { beatAt, type PlayState } from '../../shared/sync';
import { useApp } from '../App';
import { BarRow } from '../components/BarRow';
import { ChordDiagram } from '../components/ChordDiagram';
import { SongChords } from '../components/SongChords';
import { CloseX } from '../components/CloseX';
import { BassDiagram } from '../components/BassDiagram';
import { KeysDiagram } from '../components/KeysDiagram';
import { DrumGrid } from '../components/DrumGrid';
import { FINAL_HIT, SILENT, presetLabel, stepAt } from '../../shared/drums';
import { RhythmEditor } from '../components/RhythmEditor';
import { ChordHover } from '../components/ChordHover';
import { WordMenu } from '../components/WordMenu';
import { RowEditor } from '../components/RowEditor';
import type { WordClick } from '../components/BarRow';
import { barChordsUsed } from '../../shared/bars';
import { audio, Metronome } from '../stage/metronome';
import { useTicker, useWakeLock } from '../stage/useTicker';
import { useBarSelect } from '../stage/barSelect';
import { Checklist } from './Checklist';
import { TakeDialog } from './TakeDialog';
import { openLink } from './Library';
import { useCovers } from '../covers';
import { coverFor, coverUrl } from '../../shared/covers';

type Phase = 'stopped' | 'counting' | 'playing';

export function Stage({ slug, playlist }: { slug: string; playlist?: string }) {
  const { settings, update, go } = useApp();
  const { covers } = useCovers(); // our YouTube covers: a link on the stage when this song is one of them
  // Playing a playlist: where this song is in it, and the songs before and after.
  const [set, setSet] = useState<{ name: string; at: number; songs: { slug: string; title: string }[] } | null>(null);
  useEffect(() => {
    if (!playlist) { setSet(null); return; }
    void Promise.all([api.listPlaylists(), api.listSongs()]).then(([pls, songs]) => {
      const p = pls.find(x => x.id === playlist); if (!p) return;
      const list = p.slugs.map(sl => songs.find(x => x.meta.slug === sl)).filter((x): x is NonNullable<typeof x> => !!x && x.hasSheet).map(x => ({ slug: x.meta.slug, title: x.meta.title }));
      setSet({ name: p.name, at: list.findIndex(x => x.slug === slug), songs: list });
    }).catch(() => undefined);
  }, [playlist, slug]);
  // Sync with other devices: lead (others follow this device) or follow (this device follows the leader).
  const [role, setRole] = useSyncRole();
  const roleRef = useRef(role); roleRef.current = role;
  const following = role === 'follow';
  const [leaderName, setLeaderName] = useState<string | null>(null);
  const goSong = (d: number) => { if (!set) return; const n = set.songs[set.at + d]; if (n) { metro.current?.stop(); go({ name: 'stage', slug: n.slug, playlist }); } };
  const [meta, setMeta] = useState<SongMeta | null>(null);
  const [cho, setCho] = useState('');
  const [error, setError] = useState('');
  const [beat, setBeat] = useState(0); // song position in beats
  const [phase, setPhase] = useState<Phase>('stopped');
  const [countLeft, setCountLeft] = useState(0);
  const [auto, setAuto] = useState(true); // auto-advance with the tempo, or manual (pedal) mode
  const [trim, setTrim] = useState(1);
  const [controls, setControls] = useState(true);
  // Loop while practising: the bars you select (press and drag, or touch and hold then drag) play over and over.
  const [loop, setLoop] = useState<{ from: number; to: number; a: BarRef; b: BarRef } | null>(null);
  const [dragSel, setDragSel] = useState<{ a: BarRef; b: BarRef } | null>(null);
  const loopRef = useRef(loop); loopRef.current = loop;
  const [rowMenu, setRowMenu] = useState<{ i: number; x: number; y: number } | null>(null);
  const [panel, setPanel] = useState<'none' | 'checklist' | 'rhythm' | 'row'>('none');
  const [editRow, setEditRow] = useState<{ s: number; r: number } | null>(null);
  const [more, setMore] = useState(false);
  const [wordAt, setWordAt] = useState<{ s: number; r: number; click: WordClick } | null>(null);
  // A song past "learning" is locked against editing (so nothing moves by accident) until unlocked for this visit.
  const [unlocked, setUnlocked] = useState(false);
  const [take, setTake] = useState<{ start: string; t0: number } | null>(null);
  const [finished, setFinished] = useState<{ start: string; durationSec: number } | null>(null);
  const taps = useRef<number[]>([]);
  const hideTimer = useRef<number>(0);
  const saveTimer = useRef<number>(0);
  // One clock for lyrics, metronome and flash: beat `clock.beat` happened at performance time `clock.perf`.
  const clock = useRef({ perf: 0, beat: 0 });
  const countTo = useRef<number | null>(null); // song beat the count-in leads into
  const countLead = useRef(4); // beats in the count-in
  const stopAt = useRef(Infinity); // where this playback ends: a stop marker after the start, or the song's end
  const metro = useRef<Metronome | null>(null);
  metro.current ??= new Metronome();
  const rateRef = useRef(1);
  const hist = useRef(new History<string>(''));
  const [, bump] = useState(0);
  const [parts, setParts] = useState<SongParts>({});

  useEffect(() => { api.getSong(slug).then(s => { setMeta(s.meta); setCho(s.cho); setParts(s.parts ?? {}); hist.current.reset(s.cho); }).catch(e => setError(String(e))); }, [slug]);

  const ts = meta?.timeSignature ?? '4/4';
  const bpb = beatsPerBar(ts);
  const sheet = useMemo(() => (meta ? loadBarSheet(cho, meta) : null), [cho, meta?.timeSignature]);
  const tl = useMemo(() => buildBarTimeline(sheet ?? { meta: {}, defines: {}, sections: [], notesAfter: [] }, ts), [sheet, ts]);
  const rows = tl.rows;
  // The shape shown for each chord: its own, its part's, the song's, mine for all songs, or the usual one.
  // Another instrument on this device: a second guitar plays the same bars with its own capo, shapes and riffs.
  // …or a bass: the root (or slash note) of each chord, as it sounds, and where it is on the neck.
  const g2 = settings.instrument === 'guitar2' ? parts.guitar2 : undefined;
  const bass = settings.instrument === 'bass' ? parts.bass : undefined;
  const keys = settings.instrument === 'keys' ? parts.keys : undefined;
  // …or drums: the groove of the part playing, with the step playing now.
  const drums = settings.instrument === 'drums' ? parts.drums : undefined;
  const instrument: Instrument = g2 ? 'guitar2' : bass ? 'bass' : keys ? 'keys' : drums ? 'drums' : 'main';
  const part = g2 ?? bass ?? keys ?? drums;
  const partLabel = INSTRUMENTS.find(x => x.id === instrument)!.label;
  const g2prefs = g2 ? settings.shapePrefs?.[g2.tuning] : undefined;
  const nameOf = useMemo(() => {
    if (!meta) return undefined;
    if (g2) return (w: string) => guitar2Name(w, meta.transpose, meta.simplify, meta.capo, g2);
    if (bass) return (w: string) => bassNote(displayChord(w, meta.transpose, meta.simplify), meta.capo) ?? w;
    if (keys) return (w: string) => soundingChord(displayChord(w, meta.transpose, meta.simplify), meta.capo);
    return undefined;
  }, [g2, bass, keys, meta]);
  const prefs = settings.shapePrefs?.[meta?.tuning ?? ''];
  const shapeFns = useMemo(() => {
    if (!meta || !sheet) return [];
    if (g2 && nameOf) return sheet.sections.map(() => (c: { name: string }) => guitar2Shape(nameOf(c.name), g2, g2prefs));
    if (bass || keys || drums) return sheet.sections.map(() => () => null);
    const ctx = shapeCtx(meta, sheet, prefs, settings.myShapes?.[meta.tuning]);
    return sheet.sections.map(sec => (c: { name: string; shape?: string }) => {
      const name = displayChord(c.name, meta.transpose, meta.simplify);
      return shapeAt(name, ctx, name === c.name ? { occ: c.shape, section: sec } : {});
    });
  }, [sheet, meta, prefs, g2, bass, keys, drums, nameOf, g2prefs]);
  /** Rows that playback goes through (tabs without chords and skipped rows/sections are shown but not played). */
  const playable = useMemo(() => rows.filter(r => isPlayed(r.ref, sheet?.sections[r.section]) && !(sheet && isBeforeStart(sheet, r.section, r.row))).map(r => r.index), [rows, sheet]);
  const isSkipped = (i: number) => !playable.includes(i);
  // The lyrics, highlight and chord diagrams run a little ahead of the beat (Lyrics ahead), so a word is lit as you
  // sing it, not after; the click and the beat flash stay exactly on the beat.
  const leadBeats = phase === 'playing' && auto && meta ? ((settings.lyricsLead ?? 200) / 1000) * ((meta.bpm * trim) / 60) : 0;
  const visBeat = beat + leadBeats;
  const pos = locateBeat(tl, visBeat);
  const index = pos.rowIndex;
  const currentRow = rows[index];

  /** Save song settings changed on stage (BPM, transpose), lightly debounced. */
  const changeMeta = useCallback((patch: Partial<SongMeta>) => {
    setMeta(m => {
      if (!m) return m;
      const next = { ...m, ...patch };
      window.clearTimeout(saveTimer.current);
      // Following: tempo comes from the leader and transpose stays on this device; nothing is saved.
      if (roleRef.current !== 'follow') saveTimer.current = window.setTimeout(() => void api.saveSong(next, null).catch(e => setError(String(e))), 500);
      return next;
    });
  }, []);
  /** Save a changed sheet (row editor, rhythm editor, bar menu): shown at once, written a moment later (typing in the
   *  row editor is one write, not one per letter), and straight away when you leave the song or the app. */
  const metaRef = useRef(meta); metaRef.current = meta;
  const sheetSave = useRef<{ timer: number; text: string | null; meta: SongMeta | null }>({ timer: 0, text: null, meta: null });
  const ownSaves = useRef<string[]>([]); // sheets this screen wrote, so their echo doesn't undo newer typing
  const flushSheet = useCallback(() => {
    const p = sheetSave.current; window.clearTimeout(p.timer);
    const text = p.text; p.text = null;
    const m = metaRef.current && metaRef.current.slug === p.meta?.slug ? metaRef.current : p.meta;
    if (text === null || !m) return;
    ownSaves.current = [...ownSaves.current.slice(-19), text];
    void api.saveSong(m, text).catch(e => setError(String(e)));
  }, []);
  const saveSheet = useCallback((text: string) => {
    setCho(text);
    const p = sheetSave.current; p.text = text; p.meta = metaRef.current; window.clearTimeout(p.timer);
    p.timer = window.setTimeout(flushSheet, 300);
  }, [flushSheet]);
  useEffect(() => {
    window.addEventListener('pagehide', flushSheet);
    return () => { window.removeEventListener('pagehide', flushSheet); flushSheet(); };
  }, [slug, flushSheet]);
  const writeSheet = (sh: BarSheet) => serializeBarSheet({ ...sh, meta: { title: meta!.title, artist: meta!.artist || undefined, key: meta!.key || undefined, capo: meta!.capo || undefined, tuning: meta!.tuning, bpm: meta!.bpm, timeSignature: ts } }, ts);

  rateRef.current = meta ? (meta.bpm * trim) / 60 : 1;
  metro.current.muted = !settings.click;
  metro.current.volume = settings.clickVolume ?? 0.6;
  // The drum groove through the metronome (an option when the song has drums): each beat plays its part's groove.
  const grooveOn = settings.clickSound === 'groove' && !!parts.drums;
  // What the drums play on each bar: the part's groove, its fill on the part's last bar, a crash where a part starts.
  // The song ends at a stop marker or the last bar: its ending plays there, then the final hit on the next downbeat.
  const songEnd = Math.min(phase === 'stopped' ? stopBeat(tl, beat) : stopAt.current, tl.total);
  const endVisit = tl.visits.length ? locateBeat(tl, songEnd - 1e-6).visit : -1;
  const plan = useMemo(() => (parts.drums && sheet ? drumPlan(parts.drums, i => {
    const r = rows[tl.visits[i]?.rowIndex]; return r ? { index: r.section, name: sheet.sections[r.section]?.name ?? '' } : undefined;
  }, tl.visits.length, bpb, endVisit) : []), [parts.drums, sheet, tl, rows, bpb, endVisit]);
  metro.current.drums = grooveOn && sheet ? (b: number) => {
    if (parts.drums?.endHit && !loopRef.current && Math.abs(b - songEnd) < 1e-6) return { groove: FINAL_HIT, bpb, beatInBar: 0 };
    if (b >= songEnd - 1e-6) return { groove: SILENT, bpb, beatInBar: 0 }; // past the end: no click either
    const p = locateBeat(tl, b + 1e-6); const d = plan[p.visit]; if (!d) return null;
    return { groove: d.groove, bpb, beatInBar: p.beatInBar };
  } : null;

  const [anchorV, setAnchorV] = useState(0);
  const rawBeat = () => clock.current.beat + ((performance.now() - clock.current.perf) / 1000) * rateRef.current;
  /** Restart the clock at song beat `at` now (after play, a jump, or a tempo change). */
  function anchor(at: number) {
    clock.current = { perf: performance.now(), beat: at };
    setAnchorV(v => v + 1);
    const a = audio();
    if (a) metro.current!.setAnchor(a.currentTime, at, rateRef.current, bpb);
  }

  // ---- tempo engine: the song position follows the clock, bar by bar ----
  useTicker(phase !== 'stopped', () => {
    const b = rawBeat();
    if (countTo.current !== null) {
      if (b < countTo.current) { setCountLeft(countTo.current - b); return; }
      countTo.current = null; setCountLeft(0); setPhase('playing');
    }
    if (!auto) return; // manual (pedal) mode: the click keeps time, rows move by keys
    const lp = loopRef.current;
    if (lp && b >= lp.to && b < lp.to + 8) { anchor(lp.from); setBeat(lp.from); return; } // round again, no count-in
    const end = Math.min(stopAt.current, tl.total);
    if (b >= end) { setBeat(Math.max(0, end - 0.0001)); stop(); if (takeRef.current && settingsRef.current.autoTake) endTake(); } else setBeat(b);
  });
  useEffect(() => () => metro.current?.stop(), []);

  // ---- visual metronome: the frame flashes on every beat, stronger on beat 1 (same clock as the click) ----
  const flashRef = useRef<HTMLDivElement>(null);
  const bpbRef = useRef(bpb); bpbRef.current = bpb;
  const running = phase !== 'stopped';
  useEffect(() => {
    const el = flashRef.current;
    if (!el) return;
    if (!running || !settings.flash) { el.style.opacity = '0'; return; }
    let raf = 0;
    const loop = () => {
      const raw = rawBeat();
      const beatNo = Math.floor(raw + 1e-6);
      const into = raw - beatNo;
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

  // Takes: with "Rec takes" on, Play from the top starts one; it ends (and asks for a rating) when the song ends or
  // you press End take. Discard throws it away without logging it, to start again.
  const takeRef = useRef(take); takeRef.current = take;
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const liveTune = useLiveTune(!!settings.liveTune);
  function startTake() { setTake({ start: localStamp(), t0: performance.now() }); }
  function endTake() {
    const t = takeRef.current;
    if (!t) return;
    setFinished({ start: t.start, durationSec: Math.round((performance.now() - t.t0) / 1000) });
    setTake(null); takeRef.current = null;
  }
  function discardTake() { setTake(null); takeRef.current = null; }

  /** Play from the start of the current row (the top, at the end), after a one-bar count-in (none when `immediate`); a pickup is sung in the count-in. */
  function play(fromBeat?: number, immediate = false) {
    if (roleRef.current === 'follow') return; // the leader starts and stops
    if (!tl.visits.length) return;
    const from = fromBeat ?? (beat >= tl.total - 0.01 ? 0 : (tl.groups[pos.group]?.start ?? 0));
    const pickup = rows[tl.groups.find(g => g.start === from)?.rowIndex ?? 0]?.ref.pickup?.beats ?? 0;
    setBeat(from);
    stopAt.current = stopBeat(tl, from);
    if (settings.autoTake && from === 0 && !take) startTake();
    audio(); // unlock audio on this click
    // From a row's ▶ or a bar: straight in, no count-in (only a pickup's beats lead in).
    const lead = settings.countIn && !immediate ? Math.max(bpb, pickup) : pickup;
    if (lead > 0) { countTo.current = from; countLead.current = lead; anchor(from - lead); setCountLeft(lead); setPhase('counting'); } else { countTo.current = null; anchor(from); setPhase('playing'); }
    metro.current!.start();
  }
  function stop() { metro.current?.stop(); countTo.current = null; setPhase('stopped'); setCountLeft(0); }
  const toggle = () => { if (following) return; if (phase === 'stopped') play(); else stop(); };
  /** Play from a bar of a row (the bar menu's ▶ Play from this bar). */
  const playFromBar = (rowIndex: number, bar: number) => { const v = tl.visits.find(x => x.rowIndex === rowIndex && x.bar === bar); if (v) { setBeat(v.startBeat); play(v.startBeat, true); } };

  /** Jump to a beat (a row start); while playing, the clock follows. */
  function jump(to: number) {
    if (roleRef.current === 'follow' && phaseRef.current !== 'stopped') return;
    const lp = loopRef.current; if (lp && (to < lp.from - 1e-6 || to >= lp.to)) { setLoop(null); loopRef.current = null; } // went elsewhere: the loop ends
    setBeat(to);
    stopAt.current = stopBeat(tl, to);
    if (phase !== 'stopped' && auto) { countTo.current = null; setCountLeft(0); setPhase('playing'); anchor(to); }
  }
  const goGroup = (g: number) => { const t = tl.groups[Math.max(0, Math.min(tl.groups.length - 1, g))]; if (t) jump(t.start); };
  const goRow = (i: number) => { const b = rowStart(tl, i, beat); if (b !== null) jump(b); };
  const restart = () => { if (roleRef.current === 'follow') return; stop(); setBeat(0); setLoop(null); };

  // ---- sync: lead ----
  const seq = useRef(0);
  const publishNow = () => {
    if (roleRef.current !== 'lead' || !meta) return;
    const playing = phaseRef.current !== 'stopped';
    const state: PlayState = {
      leader: thisDevice(), slug, playlist, playing,
      anchorMs: playing ? macTimeOf(clock.current.perf) : macNow(), anchorBeat: playing ? clock.current.beat : beatRef.current,
      rate: rateRef.current, bpm: meta.bpm, trim, countTo: countTo.current, countLead: countLead.current,
      stopAt: Number.isFinite(stopAt.current) ? stopAt.current : tl.total, seq: ++seq.current,
    };
    void api.publishPlay(state).catch(() => undefined);
  };
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const beatRef = useRef(beat); beatRef.current = beat;
  const stoppedAt = phase === 'stopped' ? Math.round(beat * 4) / 4 : null;
  useEffect(() => { publishNow(); }, [role, phase, anchorV, slug, meta?.bpm, trim, stoppedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (role !== 'lead' || phase === 'stopped') return;
    const t = window.setInterval(publishNow, 3000); // late joiners catch up
    return () => window.clearInterval(t);
  }, [role, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- sync: follow ----
  const applyLeader = (st: PlayState) => {
    if (st.leader === thisDevice()) return;
    setLeaderName(st.leader.replace(/-[a-z0-9]{4}$/, ''));
    if (st.slug !== slug) { metro.current?.stop(); go({ name: 'stage', slug: st.slug, playlist: st.playlist }); return; }
    if (meta && (meta.bpm !== st.bpm)) setMeta(m => (m ? { ...m, bpm: st.bpm } : m));
    setTrim(st.trim); rateRef.current = st.rate;
    stopAt.current = st.stopAt; countLead.current = st.countLead;
    if (!st.playing) { metro.current?.stop(); countTo.current = null; setPhase('stopped'); setCountLeft(0); setBeat(st.anchorBeat); return; }
    const b = beatAt(st, macNow());
    if (b >= st.stopAt) { metro.current?.stop(); setPhase('stopped'); setBeat(Math.max(0, st.stopAt - 0.0001)); return; }
    clock.current = { perf: performance.now(), beat: b };
    const a = audio(); if (a) metro.current!.setAnchor(a.currentTime, b, st.rate, bpb);
    countTo.current = st.countTo !== null && b < st.countTo ? st.countTo : null;
    setBeat(Math.max(0, b));
    setPhase(countTo.current !== null ? 'counting' : 'playing');
    metro.current!.start();
  };
  const applyRef = useRef(applyLeader); applyRef.current = applyLeader;
  useEffect(() => {
    if (!following || !meta) return;
    void api.getPlay().then(st => { if (st) applyRef.current(st); }).catch(() => undefined);
    return subscribe(e => { if (e.type === 'play' && roleRef.current === 'follow') applyRef.current(e.state); });
  }, [following, meta !== null, slug]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- live updates: the song was changed on another device (or in the editor) ----
  useEffect(() => subscribe(e => {
    if (e.type !== 'changed' || e.what !== 'song' || e.slug !== slug) return;
    void api.getSong(slug).then(sg => {
      // Our own save coming back (or edits not written yet): what's on screen is the same or newer, so keep it.
      const own = ownSaves.current.indexOf(sg.cho);
      if (own >= 0) ownSaves.current.splice(0, own + 1);
      setCho(c => (c === sg.cho || own >= 0 || sheetSave.current.text !== null ? c : sg.cho));
      setParts(p => (JSON.stringify(p) === JSON.stringify(sg.parts ?? {}) ? p : sg.parts ?? {}));
      setMeta(m => (!m ? sg.meta : roleRef.current === 'follow' ? { ...sg.meta, bpm: m.bpm, transpose: m.transpose, simplify: m.simplify } : (JSON.stringify(m) === JSON.stringify(sg.meta) ? m : { ...sg.meta, transpose: m.transpose })));
    }).catch(() => undefined);
  }), [slug]);
  /** ▶ on a row: go there; on the row you are already on, play from its start. */
  const goOrPlay = (i: number) => {
    if (i !== index) { goRow(i); return; }
    const start = tl.groups[pos.group]?.rowIndex === i ? tl.groups[pos.group].start : rowStart(tl, i, -Infinity);
    if (start === null || start === undefined) return;
    if (phase === 'stopped') { setBeat(start); play(start, true); } else jump(start);
  };
  /** Play from the start of row i right away (the row menu's ▶ Play from here). */
  const goOrPlayFrom = (i: number) => {
    const start = rowStart(tl, i, -Infinity); if (start === null) return;
    if (phase === 'stopped') { setBeat(start); play(start, true); } else jump(start);
  };
  // Desktop app, or a browser that can go fullscreen (not Safari on the iPhone): otherwise no button and F does nothing.
  const canFullscreen = isDesktop || (typeof document !== 'undefined' && !!document.fullscreenEnabled);
  const fullscreen = () => { if (!canFullscreen) return; if (isDesktop) void api.toggleFullscreen(); else if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => undefined); };
  function retime(newRate: number) {
    if (phase === 'stopped') { rateRef.current = newRate; return; }
    const b = rawBeat(); rateRef.current = newRate; anchor(b);
  }
  // Locked songs keep their tempo and key: those controls (buttons and keys) only flash the lock.
  const lockedNow = !!meta && meta.status !== 'learning' && meta.status !== 'loaded' && !unlocked;
  const [lockNudge, setLockNudge] = useState(0);
  const blocked = () => { if (!lockedNow) return false; setLockNudge(n => n + 1); return true; };
  const setBpm = (bpm: number) => {
    if (roleRef.current === 'follow' || blocked()) return;
    const v = Math.max(30, Math.min(240, Math.round(bpm)));
    retime((v * trim) / 60); changeMeta({ bpm: v });
  };
  const setSpeed = (t: number) => { if (meta) retime((meta.bpm * t) / 60); setTrim(t); };
  const transpose = (d: number) => meta && !blocked() && changeMeta({ transpose: meta.transpose + d });
  const toggleClick = () => void update({ click: !settings.click });
  const tap = () => {
    if (roleRef.current === 'follow' || blocked()) return;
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
      // ⌘Z / ⇧⌘Z undo and redo edits made on the stage (bar menu, row and rhythm editors)
      if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'z' && phase === 'stopped') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (k === 'Escape' && (panel !== 'none' || rowMenu)) { setPanel('none'); setRowMenu(null); e.preventDefault(); return; }
      if (k === ' ' || k === 'Spacebar') toggle();
      else if ((k === 'u' || k === 'U') && !e.metaKey && !e.ctrlKey) void update({ tunerOff: !settings.tunerOff });
      else if (k === 'ArrowRight' || k === 'PageDown') goGroup(pos.group + 1);
      else if (k === 'ArrowLeft' || k === 'PageUp') goGroup(beat - (tl.groups[pos.group]?.start ?? 0) > bpb && phase === 'playing' && auto ? pos.group : pos.group - 1);
      else if (k === 'ArrowUp') meta && setBpm(meta.bpm + 1);
      else if (k === 'ArrowDown') meta && setBpm(meta.bpm - 1);
      else if (k === 'r' || k === 'R') restart();
      else if (k === 'f' || k === 'F') fullscreen();
      else if (k === 'm' || k === 'M') toggleClick();
      else if (k === '+' || k === '=') transpose(1);
      else if (k === '-' || k === '_') transpose(-1);
      else if (k === 'Escape' && loopRef.current) { setLoop(null); loopRef.current = null; stop(); e.preventDefault(); return; }
      else if (k === 'Escape') { stop(); setControls(true); return; }
      else if ((k === 't' || k === 'T') && !e.metaKey && !e.ctrlKey) tap();
      else return;
      e.preventDefault(); poke();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- rhythm editor in rehearsal ----
  /** `merge`: typing in one row (one undo step for the run). */
  const applyRhythm = (next: BarSheet, merge?: string) => { const text = writeSheet(next); hist.current.push(text, merge); saveSheet(text); bump(x => x + 1); };
  const undo = () => { saveSheet(hist.current.undo()); bump(x => x + 1); };
  const redo = () => { saveSheet(hist.current.redo()); bump(x => x + 1); };

  // ---- controls hide while playing; any move or tap shows them ----
  const poke = useCallback(() => {
    setControls(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControls(false), 2500);
  }, []);
  useEffect(() => { if (phase === 'stopped') { window.clearTimeout(hideTimer.current); setControls(true); } else poke(); }, [phase]);

  // ---- layout: responsive text, scroll and page modes ----
  const viewport = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Select bars to loop: the selection plays at once, over and over; ✕ on it (or Esc) ends the loop and stops playing.
  const selectingRef = useBarSelect(bodyRef, !!meta && tl.visits.length > 0 && role !== 'follow', setDragSel, (a, b) => {
    setDragSel(null);
    if (roleRef.current === 'follow') return;
    const lp = loopFromBars(tl, a, b, beat); if (!lp) return;
    const next = { ...lp, a, b };
    setLoop(next); loopRef.current = next;
    if (phaseRef.current !== 'stopped') jump(lp.from); else { setBeat(lp.from); play(lp.from, true); }
  });
  const [area, setArea] = useState({ w: 1000, h: 600 });
  useEffect(() => {
    const el = bodyRef.current; if (!el) return;
    const measure = () => {
      const p = el.querySelector<HTMLElement>('.chord-panel');
      setArea({ w: Math.max(200, el.clientWidth - (p?.offsetWidth ?? 0)), h: el.clientHeight });
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, [meta !== null, settings.showDiagrams]);
  // About 18 characters' worth of width per text size on a wide screen; a phone held upright gets bigger text
  // (rows wrap onto more lines instead of shrinking to fit across).
  const portraitPhone = area.w < 600 && area.h > area.w;
  const autoSize = Math.min(area.w * 0.9 / (portraitPhone ? 13 : 18), area.h / 6.5);
  const songSize = settings.songSizes?.[slug];
  const fontSize = songSize ?? settings.fontSize; // this song's own text size, else the default
  const scale = fontSize / 64;
  const panelW = Math.round(Math.min(340, Math.max(150, window.innerWidth * 0.16)));
  const fs = Math.max(16, Math.round(autoSize * scale));
  const [fit, setFit] = useState<{ key: string; size: number } | null>(null);

  // Scroll mode moves all the time: the lyrics glide from the playing row toward the row played next, by how far
  // the row has got (bar by bar), so the active row stays at the same height. A held bar or an instrumental keeps
  // the row in place until its time is up.
  const scrollPos = useRef({ index: 0, next: null as number | null, frac: 0, playing: false });
  scrollPos.current = { index, next: pos.nextRowIndex, frac: phase === 'playing' && auto ? pos.groupFrac : 0, playing: phase === 'playing' && auto };
  useEffect(() => {
    if (settings.stageMode !== 'scroll') return;
    let raf = 0; let y: number | null = null; let last = performance.now();
    // Scrolling by hand (wheel, trackpad, touch): stopped, the view stays where you put it; playing (or once you press
    // Play) it waits a moment, then glides back to the active line. Moving to another row while stopped follows it again.
    let manual = false; let holdUntil = 0; let lastIndex = -1;
    const bounds = () => { const vp = viewport.current!; const sc = scrollerRef.current!; return [-vp.clientHeight * 0.4, Math.max(0, sc.scrollHeight - vp.clientHeight * 0.4)]; };
    const nudge = (dy: number) => {
      if (y === null || !viewport.current || !scrollerRef.current) return;
      const [lo, hi] = bounds();
      y = Math.max(lo, Math.min(hi, y + dy));
      manual = true; holdUntil = performance.now() + 1500;
      scrollerRef.current.style.transform = `translateY(${-y}px)`;
    };
    const vpEl = viewport.current;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); fling = 0; nudge(e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY); };
    // Touch: the lyrics follow the finger, and keep gliding after it lets go (slowing down like a native scroll).
    // Not while selecting bars (touch and hold, then drag): that gesture never flings.
    let touchY: number | null = null; let lastT = 0; let vel = 0; let selecting = false;
    let fling = 0; // px per second, decaying
    const onTouchStart = (e: TouchEvent) => { touchY = e.touches.length === 1 ? e.touches[0].clientY : null; lastT = performance.now(); vel = 0; fling = 0; selecting = false; };
    const onTouchMove = (e: TouchEvent) => {
      if (selectingRef.current) { selecting = true; e.preventDefault(); return; }
      if (touchY === null || e.touches.length !== 1) return;
      const t = e.touches[0].clientY; const now = performance.now(); const dt = Math.max(1, now - lastT);
      vel = 0.7 * ((touchY - t) / dt * 1000) + 0.3 * vel; // px/s, smoothed over the last moves
      nudge(touchY - t); touchY = t; lastT = now; e.preventDefault();
    };
    const onTouchEnd = () => {
      // A finger that stopped before lifting doesn't fling.
      if (touchY !== null && !selecting && !selectingRef.current && performance.now() - lastT < 80 && Math.abs(vel) > 150) fling = Math.max(-6000, Math.min(6000, vel));
      touchY = null; vel = 0;
    };
    vpEl?.addEventListener('wheel', onWheel, { passive: false });
    vpEl?.addEventListener('touchstart', onTouchStart, { passive: true });
    vpEl?.addEventListener('touchmove', onTouchMove, { passive: false });
    vpEl?.addEventListener('touchend', onTouchEnd);
    vpEl?.addEventListener('touchcancel', onTouchEnd);
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const vp = viewport.current; const sc = scrollerRef.current;
      const sp = scrollPos.current;
      const el = rowRefs.current[sp.index];
      const nx = sp.next !== null ? rowRefs.current[sp.next] : null;
      if (fling && y !== null) {
        const before = y; nudge(fling * dt);
        fling *= Math.exp(-dt * 2.2); // about like iOS: most of the glide in the first second
        if (Math.abs(fling) < 25 || y === before) fling = 0; // slow enough, or at the end of the song
      }
      if (sp.index !== lastIndex) { if (!sp.playing && lastIndex !== -1) manual = false; lastIndex = sp.index; }
      if (vp && sc && el) {
        const mid = (e: HTMLElement) => e.offsetTop + e.offsetHeight / 2;
        const target = mid(el) + (nx ? (mid(nx) - mid(el)) * sp.frac : 0) - vp.clientHeight * 0.36;
        if (manual && y !== null) {
          if (sp.playing && now >= holdUntil) {
            // Glide back slowly: the gap shrinks by about two thirds a second.
            const off = (y - target) * Math.exp(-dt * 1.1);
            if (Math.abs(off) < 1) manual = false;
            y = target + (manual ? off : 0);
          }
        } else {
          // While playing the lyrics follow the beat directly (no easing lag); jumps glide.
          y = y === null || sp.playing ? target : y + (target - y) * Math.min(1, dt * 7);
        }
        sc.style.transform = `translateY(${-y}px)`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      vpEl?.removeEventListener('wheel', onWheel); vpEl?.removeEventListener('touchstart', onTouchStart);
      vpEl?.removeEventListener('touchmove', onTouchMove); vpEl?.removeEventListener('touchend', onTouchEnd); vpEl?.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [settings.stageMode, meta !== null, rows.length]);

  useLayoutEffect(() => {
    const el = pageRef.current;
    if (!el || settings.stageMode !== 'page' || settings.pageLines !== 4) return;
    const key = el.dataset.fit!;
    const current = fit?.key === key ? fit.size : fs;
    const slots = el.querySelectorAll<HTMLElement>('.page-slot');
    if (!slots.length) return;
    const top = el.getBoundingClientRect().top;
    const used = slots[slots.length - 1].getBoundingClientRect().bottom - top;
    const over = (used + current * 0.9) / el.clientHeight;
    if (over > 1.01 && current > 20) setFit({ key, size: Math.max(20, Math.floor(current / over)) });
    else if (fit?.key !== key) setFit({ key, size: current });
  });

  if (error) return <main className="page"><p className="error">{error}</p><button onClick={() => go({ name: 'library' })}>← Library</button></main>;
  if (!meta || !sheet) return <main className="stage"><p className="muted">Loading…</p></main>;

  const live = phase !== 'stopped' && auto;
  const lockable = meta.status !== 'learning' && meta.status !== 'loaded';
  const canEdit = !lockable || unlocked;
  const lk = lockedNow ? ' locked-ctl' : ''; // tempo and key controls of a locked song
  const editing = phase === 'stopped' && canEdit;
  const stateOf = (i: number) => (i === index ? 'current' : i === pos.nextRowIndex ? 'next' : i < index ? 'past' : 'future');
  const fillsFor = (i: number) => (i === index && live && settings.fill && phase === 'playing' ? rowFills(tl, pos) : undefined);
  const pickupFor = (i: number) => (live && settings.fill && i === pos.nextRowIndex ? pickupFill(tl, i, visBeat) : undefined);
  const nowFor = (i: number) => {
    if (i !== index) return undefined;
    return { bar: pos.bar, beat: phase === 'playing' ? pos.beatInBar : -1, pass: pos.pass, passes: pos.passes };
  };
  const rowView = (i: number, size?: number) => {
    const r = rows[i]; if (!r) return null;
    const editable = editing;
    return <BarRow shapeOf={shapeFns[r.section]} barres={settings.barreMarks !== false} nameOf={nameOf} {...selFor(i)} row={r.ref} bpb={bpb} transpose={meta.transpose} simplify={meta.simplify} showChords={settings.showChords} state={stateOf(i)} skipped={isSkipped(i)}
      editBar={wordAt && wordAt.s === r.section && wordAt.r === r.row ? wordAt.click.bar : undefined}
      onStopClick={() => applyRhythm(setRowStop(sheet, { s: r.section, r: r.row }, false))}
      onStartClick={() => applyRhythm(setRowStart(sheet, { s: r.section, r: r.row }, false))}
      fills={fillsFor(i)} pickupFill={pickupFor(i)} now={nowFor(i)} key={`${r.ref.id}-${size ?? ''}`}
      onWord={editable ? click => setWordAt({ s: r.section, r: r.row, click }) : undefined} />;
  };
  /** The selected bars of row i (while dragging, or the loop), and the ✕ on the loop's first row. */
  const selFor = (i: number) => {
    const s = dragSel ?? loop; if (!s) return {};
    const [lo, hi] = [s.a, s.b].sort((x, y) => x.row - y.row || x.bar - y.bar);
    if (i < lo.row || i > hi.row) return {};
    const n = rows[i]?.ref.bars.length ?? 0;
    const sel: [number, number] = [i === lo.row ? lo.bar : 0, i === hi.row ? hi.bar : n - 1];
    return { sel, ...(!dragSel && loop && i === lo.row ? { loopX: { bar: sel[1], onClick: () => { setLoop(null); loopRef.current = null; stop(); } } } : {}) };
  };
  const Notes = ({ i }: { i: number }) => (rows[i]?.ref.notesBefore?.length ? <div className="stage-notes">{rows[i].ref.notesBefore!.map((n, k) => <p key={k}>{n}</p>)}</div> : null);
  const sectionLabel = (i: number) => {
    const r = rows[i]; if (!r) return null;
    const s = sheet.sections[r.section];
    if (!((i === 0 || rows[i - 1].section !== r.section) && s.name)) return null;
    const riff = part?.sections[s.name];
    return <>
      <div className="section-label">{s.name}{s.repeat && s.repeat > 1 ? ` ×${s.repeat}` : ''}{riff?.note && <span className="part-note"> · {riff.note}</span>}</div>
      {riff?.tab && <pre className="sheet-tab part-tab" aria-label={`${partLabel} riff for ${s.name}`}>{riff.tab.join('\n')}</pre>}
    </>;
  };

  const at = live ? visBeat : (tl.groups[pos.group]?.start ?? 0) + 0.0001;
  const { current: curEv, next: nextEv } = chordEventsAround(tl, at);
  const curChord = curEv?.name; const nextChord = nextEv?.name;
  /** The chord as it sounds (main capo added): shown beside the bass note. */
  const sounding = (c?: string) => (c ? transposeChord(displayChord(c, meta.transpose, meta.simplify), meta.capo) : undefined);
  const diagramOf = (e: ChordEvent) => (g2 && nameOf ? guitar2Shape(nameOf(e.name), g2, g2prefs) : shapeForEvent(e, meta, sheet, vctx));
  const show = (c?: string) => (c ? (nameOf ? nameOf(c) : displayChord(c, meta.transpose, meta.simplify)) : '');
  const vctx = shapeCtx(meta, sheet, prefs, settings.myShapes?.[meta.tuning]);
  const songChords = barChordsUsed(sheet);
  const mainChords = !g2 && !bass && !keys && !drums && songChords.length > 0;
  // Every chord of the song, always in view at the top (main guitar), the one playing now marked; off: the same sheet
  // at the end of the song instead.
  const chordStrip = mainChords && settings.allChords !== false && tl.visits.length > 0;
  const cheatSheet = mainChords && !chordStrip;
  // Strip and diagrams together read as one chord area: no line between them, one ✕ (the strip's, top right) for both.
  const chordArea = chordStrip && settings.showDiagrams && !drums;
  const amzCover = coverFor(covers, meta); // this song on our YouTube channel, if we covered it
  // ‹ › beside the diagram: step through the usual shapes for the chord shown, for this whole song (as the word
  // menu's "Shape for: song"). Only for the written chord (not transposed or simplified) on the main guitar.
  const cycleShape = curEv && curChord && !g2 && !nameOf && !meta.transpose && !meta.simplify && shapeChoices(curChord, vctx).length > 1
    ? (dir: 1 | -1) => {
      const next = stepShape(curChord, vctx, shapeForEvent(curEv, meta, sheet, vctx), dir);
      if (next) applyRhythm(chooseShape(sheet, vctx, curChord, next, 'song', { s: 0, r: 0, bar: 0, chord: 0 }).sheet);
    } : null;
  // ‹ › and ← / → in the chord popup (a clicked chord in the lyrics), saved for the chord in this song.
  // Only for the written chords (not transposed or simplified) on the main guitar, as the chord panel's arrows.
  const popupShapes = !g2 && !nameOf && !meta.transpose && !meta.simplify ? spotShapeStepper(sheet, vctx, applyRhythm) : undefined;
  const shapesOff = shapesOffReason(meta, !!(g2 || nameOf));
  // The chord panel says why its ‹ › are missing, when the chord does have other shapes (main guitar only).
  const panelWhy = !g2 && !nameOf && curChord && !cycleShape && shapesOff && shapeChoices(displayChord(curChord, meta.transpose, meta.simplify), vctx).length > 1 ? shapesOff : null;
  const sectionStarts = sheet.sections.map((s, si) => ({ name: s.name || `Part ${si + 1}`, i: rows.findIndex(r => r.section === si) })).filter(s => s.i >= 0);
  const rhythmAddr = currentRow ? { s: currentRow.section, r: currentRow.row } : null;

  return (
    <main className={`stage ${controls ? '' : 'hide-controls'}`} onMouseMove={poke} onPointerDown={poke} data-phase={phase} data-slug={slug} data-beat={beat.toFixed(3)}>
      <header className="stage-top controls">
        <button onClick={() => { stop(); go({ name: 'library' }); }} aria-label="← Library">←<span className="label"> Library</span></button>
        <button onClick={() => { stop(); go({ name: 'edit', slug }); }} data-tip="Open in the song editor" aria-label="✎ Edit song">✎<span className="label"> Edit song</span></button>
        {lockable && <button key={`lock${lockNudge}`} className={`lock ${unlocked ? 'open' : ''} ${lockNudge ? 'nudge' : ''}`} onClick={() => setUnlocked(u => !u)} aria-pressed={!unlocked}
          data-tip={unlocked ? 'Editing on for this visit · click to lock' : `${meta.status[0].toUpperCase()}${meta.status.slice(1)}: locked so nothing moves by accident · click to unlock`}>{unlocked ? <>🔓<span className="label"> Editing</span></> : <>🔒<span className="label"> Locked</span></>}</button>}
        {set && set.at >= 0 && <span className="set-nav" aria-label={`Playlist ${set.name}`}>
          <button disabled={set.at === 0} onClick={() => goSong(-1)} aria-label="Previous song" data-tip={set.songs[set.at - 1] ? `Previous: ${set.songs[set.at - 1].title}` : 'First song'}>⏮</button>
          <span className="set-pos"><span className="label">♫ {set.name} · </span>{set.at + 1}/{set.songs.length}</span>
          <button disabled={set.at >= set.songs.length - 1} onClick={() => goSong(1)} aria-label="Next song" data-tip={set.songs[set.at + 1] ? `Next: ${set.songs[set.at + 1].title}` : 'Last song'}>⏭</button>
        </span>}
        {hasParts(parts) && <label className="instr-pick" data-tip="What this device plays (each device keeps its own)">
          <select value={instrument} onChange={e => void update({ instrument: e.target.value as Instrument })} aria-label="Instrument">
            {INSTRUMENTS.filter(x => x.id === 'main' || parts[x.id as Exclude<Instrument, 'main'>]).map(x => <option key={x.id} value={x.id}>{x.icon} {x.label}</option>)}
          </select>
        </label>}
<label className={`sync-role ${role}`} data-tip="Several devices signed in to your account (or on the Mac's Wi-Fi): one leads, the others follow its playback (each keeps its own view)">
          📡<select value={role} onChange={e => { audio(); setRole(e.target.value as typeof role); }} aria-label="Sync">
            <option value="off">Sync off</option><option value="lead">Lead</option><option value="follow">Follow</option>
          </select>
          {following && <small>{leaderName ? `following ${leaderName}` : 'waiting for a leader…'}</small>}
        </label>
        <div className="title"><strong>{meta.title}</strong> <span className="muted">{meta.artist}</span>
          <span className="muted small"> · {ts} · {drums ? <>Drums</> : keys ? <>Keys</> : bass ? <>Bass · {bass.tuning}</> : g2 ? <>Guitar 2 · {g2.tuning !== 'E A D G B E' ? `${g2.tuning} · ` : ''}{g2.capo ? `capo ${g2.capo}` : 'no capo'}</> : <>{meta.tuning !== 'E A D G B E' ? `${meta.tuning} · ` : ''}{meta.capo ? `capo ${meta.capo}` : 'no capo'}</>}</span></div>
        {amzCover && <button className="amz-cover-link" onClick={() => openLink(coverUrl(amzCover))} data-tip={`Our cover of ${amzCover.title} on YouTube`}>▶ AMZ cover</button>}
        {settings.liveTune && liveTune.off && settings.tunerOff && <button className="tune-warn" onClick={() => void update({ tunerOff: false })} role="status">⚠ Guitar ~{Math.abs(Math.round(liveTune.cents))}¢ {liveTune.cents < 0 ? 'flat' : 'sharp'} · tune</button>}
        <nav className="sections" aria-label="Jump to section">
          {sectionStarts.map(s => <button key={s.i} className={currentRow?.section === rows[s.i].section ? 'chip on' : 'chip'} onClick={() => goRow(s.i)}>{s.name}</button>)}
        </nav>
      </header>

      <div className="tune-slot">{!settings.tunerOff && micAvailable() && <TunerStrip tuning={meta.tuning} onHide={() => void update({ tunerOff: true })} live={!!settings.liveTune} onLive={on => void update({ liveTune: on })} liveState={liveTune} />}{chordStrip && (
        <section className={`chord-strip${chordArea ? ' joined' : ''}`} aria-label="All chords in this song">
          <SongChords chords={songChords} meta={meta} sheet={sheet} ctx={vctx} size={area.w < 560 ? 46 : 62} current={curChord} className="chord-strip-row" />
          {meta.capo ? <span className="muted small strip-capo">capo {meta.capo}</span> : null}
          {chordArea
            ? <CloseX onClick={() => void update({ allChords: false, showDiagrams: false })} label="Hide the chords" tip="Hide the chords (More → All chords and Show diagrams bring them back)" />
            : <CloseX onClick={() => void update({ allChords: false })} label="Hide all chords" tip="Hide the chords strip (More → All chords brings it back)" />}
        </section>
      )}</div>

      <div className="stage-body" ref={bodyRef}>
        {!tl.visits.length ? (
          <div className="empty-stage">
            <h2>No chord sheet for “{meta.title}” yet</h2>
            <p className="muted">Find the chords (Library → search), copy the sheet, then paste it here. Play starts once the song has bars.</p>
            <button className="primary" onClick={() => go({ name: 'edit', slug })}>+ Add the chord sheet</button>
          </div>
        ) : settings.stageMode === 'scroll' ? (
          <div className="viewport" ref={viewport}>
            <div className="scroller" ref={scrollerRef} style={{ fontSize: fs }}>
              {rows.map((r, i) => (<Fragment key={r.ref.id}>
                <Notes i={i} />
                <div ref={el => { rowRefs.current[i] = el; }} className={`stage-line ${stateOf(i)}`}>
                  {sectionLabel(i)}
                  <div className="row-wrap" data-row={i}>
                    {!isSkipped(i) && <button className={`row-go ${i === index ? 'here' : ''}`} onClick={() => goOrPlay(i)} aria-label={i === index ? `Play from row ${i + 1}` : `Go to row ${i + 1}`} data-tip={i === index ? 'Play from here' : 'Go to row'}>▶</button>}
                    {<button className="row-more" onClick={e => setRowMenu(m => (m?.i === i ? null : { i, x: e.clientX, y: e.clientY }))} aria-label={`Row ${i + 1} menu`} title="Play, edit this row">⋯</button>}
                    {rowView(i)}
                    {editing && <button className="row-edit" onClick={() => { setEditRow({ s: r.section, r: r.row }); setPanel('row'); }} aria-label={`Edit row ${i + 1}`} data-panel-toggle data-tip="Edit row">✎</button>}
                  </div>
                </div>
              </Fragment>))}
              {sheet.notesAfter.length > 0 && <div className="stage-notes">{sheet.notesAfter.map((n, k) => <p key={k}>{n}</p>)}</div>}
              {/* Cheat sheet: every chord of the song with its chosen shape, as in the editor (main guitar only). */}
              {cheatSheet && (
                <section className="stage-chords" aria-label="Chords in this song">
                  <div className="section-label">Chords in this song{meta.capo ? ` · capo ${meta.capo}` : ''}</div>
                  <SongChords chords={songChords} meta={meta} sheet={sheet} ctx={vctx} size={area.w < 560 ? 72 : 110} />
                </section>
              )}
              {/* Room below the last row so it can reach the reading line; the cheat sheet below fills it, and the scroll stops with it in view. */}
              <div className={`end-space${cheatSheet ? ' short' : ''}`} />
            </div>
          </div>
        ) : settings.pageLines === 4 ? (() => {
          const first = index - (index % 4);
          const fitKey = `${first}|${fs}|${settings.showChords}|${meta.transpose}|${area.w}x${area.h}`;
          const size = fit?.key === fitKey ? fit.size : fs;
          const page = rows.slice(first, first + 4);
          const following = rows[first + 4];
          return (
            <div className="page-mode page-four" aria-live="polite" ref={pageRef} data-fit={fitKey}>
              {page.map((r, k) => {
                const i = first + k;
                return (
                  <div key={r.ref.id} className={`page-slot ${stateOf(i)}`} style={{ fontSize: size }}>
                    <Notes i={i} />
                    {sectionLabel(i)}
                    <div className="row-wrap" data-row={i}>
                      {!isSkipped(i) && <button className={`row-go ${i === index ? 'here' : ''}`} onClick={() => goOrPlay(i)} aria-label={i === index ? `Play from row ${i + 1}` : `Go to row ${i + 1}`} data-tip={i === index ? 'Play from here' : 'Go to row'}>▶</button>}
                      {<button className="row-more" onClick={e => setRowMenu(m => (m?.i === i ? null : { i, x: e.clientX, y: e.clientY }))} aria-label={`Row ${i + 1} menu`} title="Play, edit this row">⋯</button>}
                      {rowView(i, size)}
                      {editing && <button className="row-edit" onClick={() => { setEditRow({ s: r.section, r: r.row }); setPanel('row'); }} aria-label={`Edit row ${i + 1}`} data-panel-toggle data-tip="Edit row">✎</button>}
                    </div>
                  </div>
                );
              })}
              {following && index === first + page.length - 1 && (
                <div className="page-turn" style={{ fontSize: size * 0.45 }}>
                  <span className="muted">next page ›</span>
                  {rowView(first + 4, -1)}
                </div>
              )}
            </div>
          );
        })() : (
          <div className="page-mode page-two" aria-live="polite">
            {currentRow && <>
              <div style={{ fontSize: fs }}><Notes i={index} /></div>
              <div className="section-label">{sheet.sections[currentRow.section].name || ' '}</div>
              <div className="page-current" style={{ fontSize: fs * 1.25 }}>{rowView(index)}</div>
              {(() => { const n = pos.nextRowIndex; return n !== null && rows[n] ? <div className="page-next" style={{ fontSize: fs * 0.6 }}>{rowView(n, -2)}</div> : null; })()}
            </>}
          </div>
        )}

        {settings.showDiagrams && drums && (() => {
          // On the beat itself (not ahead like the words): the step playing now in this bar's groove (or fill); what comes
          // next when it changes within the next few bars (a fill, the next part), so the drummer sees it coming.
          const at = locateBeat(tl, beat); const cur = plan[at.visit];
          const sec = cur?.section; const g = cur?.groove ?? grooveFor(drums, undefined);
          let nx: typeof cur | undefined; let inBars = 0;
          for (let j = at.visit + 1; j < Math.min(plan.length, at.visit + 5); j++) if (plan[j].base !== (cur?.base ?? g)) { nx = plan[j]; inBars = j - at.visit; break; } // a crash alone is no change
          const ng = nx?.groove;
          const what = (d: typeof cur | undefined) => `${d?.ending ? 'Ending' : d?.section || 'Song'}${d?.fill ? ' · fill' : ''}${presetLabel(d?.groove ?? g) ? ` · ${presetLabel(d?.groove ?? g)}` : ''}`;
          return (
            <aside className="chord-panel drum-panel" aria-label="Drum groove" style={{ width: Math.min(460, Math.round(panelW * 1.45)) }}>
              <CloseX onClick={() => void update({ showDiagrams: false })} label="Hide the drum groove" tip="Hide the groove (More → Show diagrams brings it back)" />
              <DrumGrid groove={g} bpb={bpb} at={phase === 'playing' ? stepAt(g, at.beatInBar, bpb) : null} label={cur ? what(cur) + (cur.ending && drums.endHit ? ' · then the final hit' : '') : sec || 'Song'} />
              {ng && <div className="next-chord"><span className="muted small">{inBars === 1 ? 'next bar' : `in ${inBars} bars`} · {what(nx)}</span><DrumGrid groove={ng} bpb={bpb} size="small" label="" /></div>}
            </aside>
          );
        })()}
        {settings.showDiagrams && !drums && curChord && (
          <aside className={`chord-panel${chordArea ? ' joined' : ''}`} aria-label="Chord diagrams" style={{ width: panelW }}>
            {!chordArea && <CloseX onClick={() => void update({ showDiagrams: false })} label="Hide chord diagrams" tip="Hide the diagrams (More → Show diagrams brings them back)" />}
            {keys ? <>
              <KeysDiagram chord={show(curChord)} size={Math.round(panelW * 0.92)} />
              {nextChord && <div className="next-chord"><span className="muted small">next</span><KeysDiagram chord={show(nextChord)} size={Math.round(panelW * 0.7)} /></div>}
            </> : bass ? <>
              <BassDiagram note={show(curChord)} chord={sounding(curChord)} tuning={bass.tuning} size={Math.round(panelW * 0.8)} />
              {nextChord && <div className="next-chord"><span className="muted small">next</span><BassDiagram note={show(nextChord)} chord={sounding(nextChord)} tuning={bass.tuning} size={Math.round(panelW * 0.5)} /></div>}
            </> : <>
              <div className="shape-cycle">
                {cycleShape && <button className="shape-arrow controls" onClick={() => cycleShape(-1)} aria-label={`Previous ${curChord} shape`} data-tip="Other shape for this chord (this song)">‹</button>}
                <ChordDiagram name={show(curChord)} shape={diagramOf(curEv!)} size={Math.round(panelW * 0.8)} capo={g2 ? g2.capo : meta.capo} />
                {cycleShape && <button className="shape-arrow controls" onClick={() => cycleShape(1)} aria-label={`Next ${curChord} shape`} data-tip="Other shape for this chord (this song)">›</button>}
              </div>
              {panelWhy && phase === 'stopped' && <p className="muted small panel-why">{panelWhy}</p>}
              {nextChord && <div className="next-chord"><span className="muted small">next</span><ChordDiagram name={show(nextChord)} shape={diagramOf(nextEv!)} size={Math.round(panelW * 0.5)} /></div>}
            </>}
          </aside>
        )}

        <div className="beat-flash" ref={flashRef} aria-hidden="true" />
        {wordAt && editing && (
          <WordMenu sheet={sheet} at={wordAt} click={wordAt.click} bpb={bpb} songChords={barChordsUsed(sheet)} transpose={meta.transpose} simplify={meta.simplify}
            onChange={applyRhythm} onClose={() => setWordAt(null)}
            shapes={part ? undefined : { ctx: vctx, capo: meta.capo, onPref: (name, key) => void update({ shapePrefs: setShapePref(settings.shapePrefs, meta.tuning, name, key) }) }}
            onRhythm={() => { const i = rows.findIndex(x => x.section === wordAt.s && x.row === wordAt.r); if (i >= 0) goRow(i); setPanel('rhythm'); }}
            onEditRow={() => { setEditRow({ s: wordAt.s, r: wordAt.r }); setPanel('row'); }}
            onUndo={undo} onRedo={redo} canUndo={hist.current.canUndo} canRedo={hist.current.canRedo}
            onPlayFrom={bar => { const i = rows.findIndex(x => x.section === wordAt.s && x.row === wordAt.r); if (i >= 0) playFromBar(i, bar); }} />
        )}
        {rowMenu && rows[rowMenu.i] && (() => {
          const i = rowMenu.i; const r = rows[i]; const sec = sheet.sections[r.section]; const a = { s: r.section, r: r.row };
          return <RowMenu x={rowMenu.x} y={rowMenu.y} rowNo={i + 1} rowLabel={`${sec.name || 'Row'} · row ${r.row + 1}`} sectionName={sec.name}
            played={isPlayed(r.ref, sec)} start={!!r.ref.start} stop={!!r.ref.stop} canPlay={!following && !isSkipped(i)}
            editBlock={!canEdit ? 'Locked: unlock editing to change the row.' : phase !== 'stopped' ? 'Pause to change the row.' : ''}
            onPlay={() => { setLoop(null); loopRef.current = null; goOrPlayFrom(i); }}
            onPlayed={on => applyRhythm(setRowPlay(sheet, a, on ? (sec.play === false ? undefined : true) : false))}
            onStart={on => applyRhythm(setRowStart(sheet, a, on))} onStop={on => applyRhythm(setRowStop(sheet, a, on))}
            onEdit={() => { setEditRow(a); setPanel('row'); }} onRhythm={() => { goRow(i); setPanel('rhythm'); }}
            onClose={() => setRowMenu(null)} />;
        })()}
        {!bass && !keys && !drums && <ChordHover ctx={g2 ? guitar2Ctx(g2, g2prefs) : vctx} capo={g2 ? g2.capo : meta.capo} hover={phase === 'stopped'} shapes={popupShapes} shapesOff={shapesOff}
          onAddShape={!g2 && !nameOf ? name => go({ name: 'chords', chord: name, tuning: meta.tuning, back: { name: 'stage', slug, playlist } }) : undefined} />}
        {set && phase === 'stopped' && tl.total > 0 && beat >= Math.min(stopBeat(tl, 0), tl.total) - 0.01 && set.songs[set.at + 1] && (
          <div className="next-song"><button className="primary" onClick={() => goSong(1)}>Next: {set.songs[set.at + 1].title} ⏭</button></div>
        )}
        {phase === 'counting' && <div className="count-in" aria-live="assertive">{Math.max(1, Math.floor(countLead.current - countLeft) + 1)}</div>}
        {panel === 'checklist' && <div className="overlay-panel"><Checklist tuning={meta.tuning} onClose={() => setPanel('none')} /></div>}
        {panel === 'row' && editRow && sheet.sections[editRow.s]?.rows[editRow.r] && editing && (
          <div className="overlay-panel wide">
            <RowEditor sheet={sheet} at={editRow} bpb={bpb} songChords={barChordsUsed(sheet)} transpose={meta.transpose} simplify={meta.simplify}
              onChange={(next, focus, typing) => { applyRhythm(next, typing ? `row ${editRow.s}:${editRow.r}` : undefined); if (focus) setEditRow(focus); }}
              onRhythm={() => { const i = rows.findIndex(x => x.section === editRow.s && x.row === editRow.r); if (i >= 0) goRow(i); setPanel('rhythm'); }}
              onClose={() => setPanel('none')} onUndo={undo} onRedo={redo} canUndo={hist.current.canUndo} canRedo={hist.current.canRedo} />
          </div>
        )}
        {panel === 'rhythm' && rhythmAddr && sheet.sections[rhythmAddr.s]?.rows[rhythmAddr.r] && canEdit && (
          <div className="overlay-panel wide">
            <RhythmEditor sheet={sheet} at={rhythmAddr} bpb={bpb} transpose={meta.transpose} simplify={meta.simplify}
              onChange={applyRhythm} onUndo={undo} onRedo={redo} canUndo={hist.current.canUndo} canRedo={hist.current.canRedo} onClose={() => setPanel('none')} />
          </div>
        )}
      </div>

      <footer className="stage-bottom controls">
        {more && (
          <div className="more-panel" role="group" aria-label="More controls">
            <label className="toggle" title="Rows move with the tempo; off: move them yourself with → / the pedal"><input type="checkbox" checked={auto} onChange={e => { setAuto(e.target.checked); stop(); }} /> Auto-scroll</label>
            <label className="toggle" title="Karaoke highlight across the active row"><input type="checkbox" checked={settings.fill} onChange={e => void update({ fill: e.target.checked })} /> Lyrics fill</label>
            <label className="trim" title="The lyrics, highlight and chord diagrams run this far ahead of the beat; the click stays on the beat">Lyrics ahead {settings.lyricsLead ?? 200} ms<input type="range" min={0} max={600} step={25} value={settings.lyricsLead ?? 200} onChange={e => void update({ lyricsLead: Number(e.target.value) })} aria-label="Lyrics ahead (ms)" /></label>
            <button className={settings.flash ? 'on' : ''} aria-pressed={settings.flash} onClick={() => void update({ flash: !settings.flash })}>Beat flash</button>
            {settings.click && parts.drums && <label className="trim" title="Play the song's drum groove instead of the click">Sound<select value={grooveOn ? 'groove' : 'click'} onChange={e => void update({ clickSound: e.target.value as 'click' | 'groove' })} aria-label="Metronome sound">
              <option value="click">Click</option><option value="groove">Drum groove</option></select></label>}
            {settings.click && <label className="trim" title="Metronome volume">Vol<input type="range" min={0.05} max={1} step={0.05} value={settings.clickVolume ?? 0.6} onChange={e => void update({ clickVolume: Number(e.target.value) })} aria-label="Metronome volume" /></label>}
            <label className="trim">Speed {Math.round(trim * 100)}%<input type="range" min={0.9} max={1.1} step={0.01} value={trim} onChange={e => setSpeed(Number(e.target.value))} aria-label="Speed" /></label>
            <span className={`stepper${lk}`} title={lockedNow ? 'Locked: unlock to change the key' : 'Transpose (− / +)'}><button aria-disabled={lockedNow} onClick={() => transpose(-1)} aria-label="Transpose down">♭</button><output>Key {meta.transpose > 0 ? '+' : ''}{meta.transpose}</output><button aria-disabled={lockedNow} onClick={() => transpose(1)} aria-label="Transpose up">♯</button></span>
            <button onClick={() => void update({ stageMode: settings.stageMode === 'scroll' ? 'page' : 'scroll' })}>{settings.stageMode === 'scroll' ? 'Page mode' : 'Scroll mode'}</button>
            {settings.stageMode === 'page' && <button onClick={() => void update({ pageLines: settings.pageLines === 2 ? 4 : 2 })}>{settings.pageLines} lines</button>}
            <label className="trim" title="Text size for this song (each song keeps its own)">Text {Math.round(scale * 100)}%{songSize !== undefined ? ' · this song' : ''}<input type="range" min={32} max={128} step={4} value={fontSize} onChange={e => void update({ songSizes: { ...settings.songSizes, [slug]: Number(e.target.value) } })} aria-label="Text size" /></label>
            {songSize !== undefined && songSize !== settings.fontSize && <span className="stepper">
              <button className="small" onClick={() => { const { [slug]: _, ...rest } = settings.songSizes ?? {}; void update({ songSizes: rest }); }} title={`Back to the default size (${Math.round(settings.fontSize / 64 * 100)}%)`}>↺ Default</button>
              <button className="small" onClick={() => { const { [slug]: _, ...rest } = settings.songSizes ?? {}; void update({ fontSize: songSize, songSizes: rest }); }} title="Make this the default size for songs without their own">Use for all</button>
            </span>}
            <button className={settings.barreMarks !== false ? 'on' : ''} aria-pressed={settings.barreMarks !== false} onClick={() => void update({ barreMarks: settings.barreMarks === false })} title="Mark chords played as a barre: the fret in roman numerals next to the name (G III = barre at fret 3)">Barre marks</button>
            <button onClick={() => void update({ showDiagrams: !settings.showDiagrams })}>{settings.showDiagrams ? 'Hide' : 'Show'} diagrams</button>
            {mainChords && <button className={settings.allChords !== false ? 'on' : ''} aria-pressed={settings.allChords !== false} onClick={() => void update({ allChords: settings.allChords === false })} title="Every chord of the song in a strip at the top, the one playing now marked">All chords</button>}
            <button onClick={() => setPanel(p => (p === 'checklist' ? 'none' : 'checklist'))}>Checklist</button>
            <button onClick={() => void update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? 'Light' : 'Dark'}</button>
            {canFullscreen && <button onClick={fullscreen} title="Fullscreen (F)">⛶ Fullscreen</button>}
          </div>
        )}
        <div className="main-row">
          <span className="transport">
            <button disabled={following} onClick={restart} data-tip="To the start (R)" aria-label="Restart"><TIcon d="M5 5v14M19 5l-7 7 7 7M12 5l-7 7 7 7" /></button>
            <button onClick={() => goGroup(pos.group - 1)} data-tip="Previous line (←)" aria-label="Previous line"><TIcon d="M15 5l-7 7 7 7" /></button>
            <button className="play" disabled={!tl.visits.length || following} onClick={toggle} aria-label={phase === 'stopped' ? 'Play' : 'Pause'}>{phase === 'stopped' ? '▶' : '❚❚'}</button>
            <button onClick={() => goGroup(pos.group + 1)} data-tip="Next line (→)" aria-label="Next line"><TIcon d="M9 5l7 7-7 7" /></button>
            <button onClick={() => goGroup(tl.groups.length - 1)} data-tip="To the last line" aria-label="To the end"><TIcon d="M19 5v14M5 5l7 7-7 7M12 5l7 7-7 7" /></button>
          </span>
          <span className="beats" aria-hidden="true">{Array.from({ length: bpb }, (_, b) => <i key={b} className={(phase === 'counting' ? Math.floor(((rawBeat() % bpb) + bpb) % bpb) === b : phase === 'playing' && Math.floor(((rawBeat() % bpb) + bpb) % bpb) === b) ? 'on' : ''} />)}</span>
          <span className={`stepper${lk}`} title={lockedNow ? 'Locked: unlock to change the tempo' : 'Tempo (↑/↓)'}><button disabled={following} aria-disabled={lockedNow} onClick={() => setBpm(meta.bpm - 1)} aria-label="Slower">−</button><output>{meta.bpm}<small> BPM</small></output><button disabled={following} aria-disabled={lockedNow} onClick={() => setBpm(meta.bpm + 1)} aria-label="Faster">+</button></span>
          <button className={`tap${lk}`} disabled={following} aria-disabled={lockedNow} onClick={tap} data-tip={lockedNow ? 'Locked: unlock to set the tempo' : 'Tap 4 or more times on the beat to set the tempo (T)'}>👆<span className="label"> Tap tempo</span></button>
          <button className={settings.tunerOff ? '' : 'on'} onClick={() => void update({ tunerOff: !settings.tunerOff })} aria-pressed={!settings.tunerOff} aria-label="Tuner" data-tip={settings.tunerOff ? 'Show the tuner at the top (U)' : 'Hide the tuner (U)'}>🎸<span className="label"> Tuner</span></button>
          <button className={settings.click ? 'on' : ''} onClick={toggleClick} aria-pressed={settings.click} title={grooveOn ? 'Metronome: drum groove (M)' : 'Metronome (M)'}>{settings.click ? (grooveOn ? '🥁' : '🔊') : '🔇'}<span className="label"> {grooveOn ? 'Groove' : 'Metronome'}</span></button>
          {take ? <>
            <button className="rec on" onClick={endTake} data-tip="End the take and rate it">●<span className="label"> End take</span></button>
            <button onClick={discardTake} aria-label="Discard take" data-tip="Throw this take away (not logged) and start again">✕<span className="label"> Discard</span></button>
          </> : <button className={`rec ${settings.autoTake ? 'armed' : ''}`} aria-pressed={settings.autoTake} onClick={() => void update({ autoTake: !settings.autoTake })} aria-label="Rec takes"
              data-tip={settings.autoTake ? 'Rec takes on: Play from the top starts a take; it ends when the song does' : 'Rec takes off: turn on to record a take every time you play from the top'}>●<span className="label"> Rec takes {settings.autoTake ? 'on' : 'off'}</span></button>}
          {phase === 'stopped' && (hist.current.canUndo || hist.current.canRedo) && <>
            <button disabled={!hist.current.canUndo} onClick={undo} aria-label="Undo" data-tip="Undo the last change (⌘Z)">↶<span className="label"> Undo</span></button>
            <button disabled={!hist.current.canRedo} onClick={redo} aria-label="Redo" data-tip="Redo (⇧⌘Z)">↷</button>
          </>}
          {editing && <button className={panel === 'rhythm' ? 'on' : ''} onClick={() => setPanel(p => (p === 'rhythm' ? 'none' : 'rhythm'))} aria-label="Edit rhythm" data-panel-toggle>✎<span className="label"> Rhythm</span></button>}
          <button className={`more-btn ${more ? 'on' : ''}`} onClick={() => setMore(m => !m)} aria-expanded={more}>More {more ? '▾' : '▴'}</button>
        </div>
      </footer>

      {finished && <TakeDialog slug={slug} meta={meta} finished={finished} onDone={() => setFinished(null)} />}
    </main>
  );
}

/** Transport icon: chevrons drawn as strokes, so |<<  <  >  >>| all match. */
function TIcon({ d }: { d: string }) {
  return <svg className="t-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
