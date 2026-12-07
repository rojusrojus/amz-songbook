// The chord wheel: like the old metal chord tutor with a rotating disc. Turn the wheel to a key and its chords line
// up in the window; pick any chord type to see its notes, formula and every shape; or press frets to name a chord.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { useApp, type Route } from '../App';
import { ChordDiagram } from '../components/ChordDiagram';
import {
  chordNotes, ENHARMONIC, keyChords, nameShape, shapeInterval, pretty, QUALITIES, qualityBySuffix, shapeMidi, shapeNoteNames, shapePlays,
  TUNINGS, WHEEL, WHEEL_MINORS, WHEEL_SIGNATURE, wheelIndex, type QualityGroup,
} from '../../shared/chordWheel';
import { noteToPc, parseChord, transposeChord } from '../../shared/chords';
import { shapeKey } from '../../shared/shapes';
import { setMyShape, setShapePref } from '../stage/shapes';
import type { ChordShape } from '../../shared/model';
import { uniformShift, voicingOptions } from '../../shared/voicings';

interface WheelState { key: string; root: string; suffix: string; tuning: string; capo: number; namesAreShapes: boolean; picked: number[]; gridBase: number; namerView: 'chart' | 'neck' }
const KEY = 'amz-chord-wheel';
const START: WheelState = { key: 'G', root: 'G', suffix: '', tuning: 'E A D G B E', capo: 0, namesAreShapes: true, picked: [0, 0, 0, 0, 0, 0], gridBase: 1, namerView: 'chart' };
// Strings ring open until they're muted, as on the guitar (a blank chart = all six open).
function load(): WheelState {
  try {
    const s: WheelState = { ...START, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    // Kept from before strings rang open: an all-muted chart is the old blank one.
    return s.picked.every(f => f === -1) ? { ...s, picked: START.picked } : s;
  } catch { return START; }
}

// ---- a plucked-string sound, so a shape can be heard (no samples needed) ----
let ac: AudioContext | null = null;
function strum(midis: number[]) {
  if (!midis.length) return;
  try {
    ac ??= new AudioContext();
    if (ac.state === 'suspended') void ac.resume();
    const t0 = ac.currentTime + 0.03; const vol = 0.5 / Math.sqrt(midis.length);
    midis.forEach((m, i) => {
      const t = t0 + i * 0.045;
      const o = ac!.createOscillator(); const f = ac!.createBiquadFilter(); const g = ac!.createGain();
      o.type = 'triangle'; o.frequency.value = 440 * 2 ** ((m - 69) / 12);
      f.type = 'lowpass'; f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(700, t + 1.2);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.connect(f).connect(g).connect(ac!.destination); o.start(t); o.stop(t + 2.5);
    });
  } catch { /* no audio here */ }
}

// ---- the wheel ----
const R_OUT = 172; const R_MID = 118; const R_IN = 74;
const pt = (r: number, deg: number) => [r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180)] as const;
function sector(r0: number, r1: number, a0: number, a1: number) {
  const [x0, y0] = pt(r1, a0); const [x1, y1] = pt(r1, a1); const [x2, y2] = pt(r0, a1); const [x3, y3] = pt(r0, a0);
  return `M${x0},${y0} A${r1},${r1} 0 0 1 ${x1},${y1} L${x2},${y2} A${r0},${r0} 0 0 0 ${x3},${y3} Z`;
}
const sig = (n: number) => (n === 0 ? 'no ♯ or ♭' : n > 0 ? `${n} ♯` : `${-n} ♭`);

function Wheel({ keyName, chord, onKey, onChord }: { keyName: string; chord: { root: string; suffix: string }; onKey: (k: string) => void; onChord: (root: string, suffix: string) => void }) {
  // The disc turns the short way round to the chosen key, which then sits in the window at the top.
  const idx = wheelIndex(keyName);
  const [angle, setAngle] = useState(-idx * 30);
  useEffect(() => { setAngle(a => { let d = (-idx * 30 - a) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return a + d; }); }, [idx]);
  const sel = (root: string, suffix: string) => noteToPc(root) === noteToPc(chord.root) && suffix === chord.suffix;
  const kc = keyChords(keyName);
  const turn = (d: number) => onKey(WHEEL[(idx + d + 12) % 12]);
  return (
    <div className="cw-wheel">
      <svg viewBox="-190 -190 380 380" role="group" aria-label={`Chord wheel turned to the key of ${keyName}`}>
        <g className="cw-disc" style={{ transform: `rotate(${angle}deg)` }}>
          {WHEEL.map((k, i) => {
            const a0 = i * 30 - 15; const a1 = i * 30 + 15; const [lx, ly] = pt((R_OUT + R_MID) / 2, i * 30); const [mx, my] = pt((R_MID + R_IN) / 2 + 6, i * 30);
            const minor = WHEEL_MINORS[i]; const mRoot = minor.slice(0, -1);
            return <g key={k}>
              <path d={sector(R_MID, R_OUT, a0, a1)} className={`cw-seg major ${sel(k, '') ? 'sel' : ''}`} onClick={() => { onKey(k); onChord(k, ''); }}><title>{`${k} major: turn the wheel to the key of ${k}`}</title></path>
              <text x={lx} y={ly} className="cw-label major" style={{ transform: `rotate(${-angle}deg)` }}>{pretty(k)}{ENHARMONIC[k] && <tspan className="cw-enh" x={lx} dy="15">{pretty(ENHARMONIC[k])}</tspan>}</text>
              <path d={sector(R_IN, R_MID, a0, a1)} className={`cw-seg minor ${sel(mRoot, 'm') ? 'sel' : ''}`} onClick={() => onChord(mRoot, 'm')}><title>{`${minor}: the relative minor of ${k}`}</title></path>
              <text x={mx} y={my} className="cw-label minor" style={{ transform: `rotate(${-angle}deg)` }}>{pretty(minor)}</text>
            </g>;
          })}
        </g>
        {/* The window: fixed, it frames the key's chords (IV I V over ii vi iii), like the slot in a chord tutor. */}
        <path d={sector(R_IN, R_OUT, -45, 45)} className="cw-window" />
        {([[-30, 'IV'], [0, 'I'], [30, 'V']] as const).map(([a, r]) => { const [x, y] = pt(R_OUT + 11, a); return <text key={r} x={x} y={y} className="cw-roman">{r}</text>; })}
        {([[-30, 'ii'], [0, 'vi'], [30, 'iii']] as const).map(([a, r]) => { const [x, y] = pt(R_IN + 8, a); return <text key={r} x={x} y={y} className="cw-roman small">{r}</text>; })}
        <circle r={R_IN - 2} className="cw-hub" />
        <text y={-26} className="cw-hub-key">{pretty(keyName)}</text>
        <text y={-8} className="cw-hub-sub">{sig(WHEEL_SIGNATURE[idx])}</text>
        <g className={`cw-dim ${sel(kc[6].root, 'dim') ? 'sel' : ''}`} onClick={() => onChord(kc[6].root, 'dim')}>
          <rect x={-34} y={6} width={68} height={30} rx={8} />
          <text y={26}>vii° {pretty(kc[6].root)}°</text>
          <title>{`${kc[6].root}dim: the diminished chord of ${keyName}`}</title>
        </g>
        <text y={52} className="cw-hub-sub">key of {pretty(keyName)}</text>
      </svg>
      <div className="cw-turn">
        <button onClick={() => turn(-1)} aria-label="Turn the wheel: one flat more">⟲ ♭</button>
        <span className="muted small">turn the wheel or tap a chord</span>
        <button onClick={() => turn(1)} aria-label="Turn the wheel: one sharp more">♯ ⟳</button>
      </div>
    </div>
  );
}

// ---- name this chord: press frets ----
const FRETS = 12;
function FretPicker({ picked, tuning, capo, onChange }: { picked: number[]; tuning: string; capo: number; onChange: (f: number[]) => void }) {
  const names = tuning.trim().split(/\s+/);
  // Tap a fret again: lift the finger (the string rings open); tap the open spot again: mute it.
  const set = (s: number, f: number) => onChange(picked.map((v, i) => (i === s ? (v === f ? (f === 0 ? -1 : 0) : f) : v)));
  return (
    <div className="cw-board" role="grid" aria-label="Fretboard: press frets to name the chord">
      <div className="cw-board-row head" aria-hidden="true">
        <span className="cw-sname" />
        {Array.from({ length: FRETS + 1 }, (_, f) => <span key={f} className="cw-fnum">{f === 0 ? (capo ? `capo ${capo}` : 'open') : f}</span>)}
      </div>
      {[5, 4, 3, 2, 1, 0].map(s => (
        <div key={s} className="cw-board-row" role="row">
          <button className={`cw-sname ${picked[s] < 0 ? 'muted-string' : ''}`} onClick={() => onChange(picked.map((v, i) => (i === s ? -1 : v)))} title="Mute this string" aria-label={`String ${6 - s} (${names[s]}): mute`}>{pretty(names[s] ?? '')}{picked[s] < 0 && <small> ×</small>}</button>
          {Array.from({ length: FRETS + 1 }, (_, f) => (
            <button key={f} role="gridcell" className={`cw-fret ${f === 0 ? 'nut' : ''} ${[3, 5, 7, 9, 12].includes(f) && s === 2 ? 'inlay' : ''} ${picked[s] === f ? 'on' : ''}`}
              onClick={() => set(s, f)} aria-pressed={picked[s] === f} aria-label={`String ${6 - s} (${names[s]}), ${f === 0 ? 'open' : `fret ${f}`}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

// ---- name this chord: an empty chord chart to mark ----
const G = { left: 34, gap: 30, top: 56, row: 38, rows: 5 };
const gx = (s: number) => G.left + s * G.gap;
/**
 * A blank chord chart, as in a chord book: strings top to bottom of the page, low E on the left. Tap a spot to put a
 * finger there (tap it again to lift it: the string rings open again); drag along a fret for a barre. Strings with
 * no finger ring open; above the nut, tap o to mute a string (×) and again to let it ring. ▲ ▼ move the chart up and down the neck.
 */
function ChordGrid({ picked, base, tuning, onChange, onBase }: { picked: number[]; base: number; tuning: string; onChange: (f: number[]) => void; onBase: (b: number) => void }) {
  const names = tuning.trim().split(/\s+/);
  const svg = useRef<SVGSVGElement>(null);
  // A drag along one fret paints (or lifts) every string it passes: a barre in one move.
  const drag = useRef<{ fret: number; mode: 'put' | 'lift'; done: Set<number>; frets: number[] } | null>(null);
  const cellAt = (e: RPointerEvent) => {
    const el = svg.current; if (!el) return null;
    const pt0 = el.createSVGPoint(); pt0.x = e.clientX; pt0.y = e.clientY;
    const p = pt0.matrixTransform(el.getScreenCTM()!.inverse());
    const s = Math.round((p.x - G.left) / G.gap); const r = Math.floor((p.y - G.top) / G.row);
    if (s < 0 || s > 5 || p.x < G.left - G.gap / 2 || p.x > gx(5) + G.gap / 2) return null;
    if (p.y < G.top - 34) return null;
    if (p.y < G.top) return { s, fret: 0, top: true };
    if (r < 0 || r >= G.rows) return null;
    return { s, fret: base + r, top: false };
  };
  const down = (e: RPointerEvent) => {
    const c = cellAt(e); if (!c) return;
    e.preventDefault();
    if (c.top) { onChange(picked.map((v, i) => (i === c.s ? (v === 0 ? -1 : 0) : v))); return; } // × ⇄ o (a fretted string: open)
    const mode = picked[c.s] === c.fret ? 'lift' : 'put';
    const frets = picked.map((v, i) => (i === c.s ? (mode === 'put' ? c.fret : 0) : v));
    drag.current = { fret: c.fret, mode, done: new Set([c.s]), frets };
    (e.target as Element).setPointerCapture?.(e.pointerId);
    onChange(frets);
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current; if (!d) return;
    const c = cellAt(e); if (!c || c.top || c.fret !== d.fret || d.done.has(c.s)) return;
    d.done.add(c.s);
    d.frets = d.frets.map((v, i) => (i === c.s ? (d.mode === 'put' ? d.fret : (v === d.fret ? 0 : v)) : v));
    onChange(d.frets);
  };
  const up = () => { drag.current = null; };
  const w = gx(5) + 30; const h = G.top + G.rows * G.row + 30;
  // A barre: one fret held on three or more neighbouring strings, lowest fret of the shape.
  const pressed = picked.filter(f => f > 0);
  const minF = pressed.length ? Math.min(...pressed) : 0;
  // As in the chord diagrams: from the lowest sounding string, no open strings, every string between at that fret or higher.
  const on = picked.map((f, i) => (f === minF ? i : -1)).filter(i => i >= 0);
  const lowest = picked.findIndex(f => f >= 0);
  const spans = on.length >= 2 && on[0] === lowest && !picked.includes(0) && on[on.length - 1] - on[0] >= 2 && picked.slice(on[0], on[on.length - 1] + 1).every(f => f >= minF);
  const barre = spans && minF >= base && minF < base + G.rows ? { from: on[0], to: on[on.length - 1], fret: minF } : null;
  return (
    <div className="cw-grid-chart">
      <svg ref={svg} viewBox={`0 0 ${w} ${h}`} className="cw-chart" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        role="grid" aria-label="Chord chart: tap the spots where your fingers go">
        {/* × / o above the nut, or the fret of a finger that's off this part of the chart */}
        {picked.map((f, s) => {
          const off = f > 0 && (f < base || f >= base + G.rows);
          return <text key={s} x={gx(s)} y={G.top - 14} className={`cw-mark ${f === -1 ? 'muted' : ''}`}>{f === -1 ? '×' : f === 0 ? 'o' : off ? `${f}` : ''}</text>;
        })}
        {base === 1 ? <rect x={gx(0) - 2} y={G.top - 5} width={gx(5) - gx(0) + 4} height={6} className="cw-chart-nut" />
          : <text x={gx(0) - 14} y={G.top + G.row / 2 + 5} className="cw-chart-base">{base}</text>}
        {Array.from({ length: G.rows + 1 }, (_, i) => <line key={`f${i}`} x1={gx(0)} x2={gx(5)} y1={G.top + i * G.row} y2={G.top + i * G.row} className="cw-chart-fret" />)}
        {Array.from({ length: 6 }, (_, s) => <line key={`s${s}`} x1={gx(s)} x2={gx(s)} y1={G.top} y2={G.top + G.rows * G.row} className="cw-chart-string" />)}
        {Array.from({ length: G.rows }, (_, r) => [3, 5, 7, 9, 12, 15].includes(base + r) && <circle key={`i${r}`} cx={gx(5) + 18} cy={G.top + (r + 0.5) * G.row} r={3} className="cw-chart-inlay" />)}
        {/* every spot can be tapped */}
        {Array.from({ length: G.rows }, (_, r) => Array.from({ length: 6 }, (_, s) => (
          <rect key={`h${r}-${s}`} x={gx(s) - G.gap / 2} y={G.top + r * G.row} width={G.gap} height={G.row} className="cw-chart-hit" />
        )))}
        {barre && <rect x={gx(barre.from) - 11} y={G.top + (barre.fret - base + 0.5) * G.row - 11} width={gx(barre.to) - gx(barre.from) + 22} height={22} rx={11} className="cw-chart-dot" />}
        {picked.map((f, s) => (f > 0 && f >= base && f < base + G.rows && !(barre && f === barre.fret && s >= barre.from && s <= barre.to)
          ? <circle key={`d${s}`} cx={gx(s)} cy={G.top + (f - base + 0.5) * G.row} r={11} className="cw-chart-dot" /> : null))}
        {names.map((n, s) => <text key={`n${s}`} x={gx(s)} y={G.top + G.rows * G.row + 20} className="cw-chart-name">{pretty(n)}</text>)}
      </svg>
      <div className="cw-chart-move">
        <button className="small" onClick={() => onBase(Math.max(1, base - 1))} disabled={base <= 1} aria-label="Move the chart toward the nut">▲</button>
        <small className="muted">{base === 1 ? 'nut' : `fret ${base}`}</small>
        <button className="small" onClick={() => onBase(Math.min(15, base + 1))} aria-label="Move the chart up the neck">▼</button>
      </div>
    </div>
  );
}

const GROUPS: QualityGroup[] = ['Triads', 'Suspended & added', 'Sixths & sevenths', 'Ninths'];

/** Opened from a song's chord popup: that chord and tuning, its usual shape on the chart. */
function opening(chord?: string, tuning?: string): WheelState {
  const s = load();
  if (!chord) return s;
  const c = parseChord(chord);
  const q = c && (QUALITIES.find(x => x.suffix === c.quality) ?? QUALITIES.find(x => x.aka.includes(c.quality)));
  const next: WheelState = { ...s, tuning: tuning ?? s.tuning, ...(c ? { root: c.root, suffix: q ? q.suffix : '' } : {}) };
  const usual = voicingOptions(chord, { tuning: next.tuning, chordsAreShapes: next.namesAreShapes, defines: {}, prefs: {} }, 1)[0];
  return usual ? { ...next, picked: usual.frets, gridBase: usual.baseFret, namerView: 'chart' } : next;
}

export function ChordWheel({ chord, tuning, back }: { chord?: string; tuning?: string; back?: Route } = {}) {
  const { go, settings, update } = useApp();
  const [st, setSt] = useState<WheelState>(() => opening(chord, tuning));
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* private mode */ } }, [st]);
  const set = (p: Partial<WheelState>) => setSt(s => ({ ...s, ...p }));
  const q = qualityBySuffix(st.suffix);
  const narrow = typeof window !== 'undefined' && window.innerWidth < 600; // phone: two shapes per row
  const name = st.root + q.suffix;
  const shift = uniformShift(st.tuning);
  const shifted = shift !== null && shift !== 0;
  // My own shapes (and my usual one) for this tuning, saved in the settings: offered for the chord in every song.
  const mineAll = settings.myShapes?.[st.tuning] ?? {};
  const prefs = settings.shapePrefs?.[st.tuning] ?? {};
  const myKeys = (n: string) => [...(mineAll[n] ?? []), ...(prefs[n] && !(mineAll[n] ?? []).includes(prefs[n]) ? [prefs[n]] : [])];
  const ctx = { tuning: st.tuning, chordsAreShapes: st.namesAreShapes, defines: {}, prefs: {}, mine: { [name]: myKeys(name) } };
  const shapes = useMemo(() => voicingOptions(name, ctx, 12).filter(s => myKeys(name).includes(shapeKey(s)) || shapePlays(s, st.root, q, st.tuning, st.namesAreShapes)),
    [name, st.tuning, st.namesAreShapes, settings.myShapes, settings.shapePrefs]); // eslint-disable-line react-hooks/exhaustive-deps
  const usualKey = prefs[name] ?? (shapes[0] ? shapeKey(shapes[0]) : '');
  const tuningName = TUNINGS.find(t => t.tuning === st.tuning)?.name ?? st.tuning;
  const addMine = (n: string, key: string) => void update({ myShapes: setMyShape(settings.myShapes, st.tuning, n, key) });
  const removeMine = (n: string, key: string) => void update({
    myShapes: setMyShape(settings.myShapes, st.tuning, n, key, true),
    ...(prefs[n] === key ? { shapePrefs: setShapePref(settings.shapePrefs, st.tuning, n, null) } : {}),
  });
  const makeUsual = (n: string, key: string | null) => void update({ shapePrefs: setShapePref(settings.shapePrefs, st.tuning, n, key) });
  const notes = chordNotes(st.root, q);
  // What the shapes really sound like: with a capo, and in a tuning shifted down when the names are shapes.
  const soundShift = st.capo + (shifted && st.namesAreShapes ? shift! : 0);
  const sounding = soundShift ? transposeChord(name, soundShift) : null;
  // Heard as played: the fingered frets on the real strings, plus the capo.
  const hear = (s: ChordShape) => strum(shapeMidi(s.frets, st.tuning, st.capo));
  const kc = keyChords(st.key);
  const inKey = kc.find(c => noteToPc(c.root) === noteToPc(st.root) && c.suffix === st.suffix);

  const picked = st.picked;
  const named = useMemo(() => nameShape(picked, st.tuning), [picked, st.tuning]);
  const pickedNotes = shapeNoteNames(picked, st.tuning, st.capo);
  const pressed = picked.filter(f => f > 0);
  const pickedShape: ChordShape = { frets: picked, baseFret: !pressed.length || Math.max(...pressed) <= 5 ? 1 : Math.min(...pressed) };
  const sounds = picked.some(f => f >= 0);
  const top = named[0];
  // The name songs use for this shape: tuned down with names as shapes, a G shape is called G.
  const saveName = top ? (shifted && st.namesAreShapes ? transposeChord(top.name, -shift!) : top.name) : null;
  const interval = top ? null : shapeInterval(picked, st.tuning);
  const topSounding = top && st.capo ? transposeChord(top.name, st.capo) : null;
  const chooseNamed = (n: (typeof named)[number]) => set({ root: n.root, suffix: n.quality.suffix });

  return (
    <main className="page chord-wheel">
      <header className="topbar">
        <button onClick={() => go(back ?? { name: 'library' })}>{back ? '← Back to the song' : '← Library'}</button>
        <h1>Chord wheel</h1>
        <div className="row cw-opts">
          <label className="trim">Tuning<select value={st.tuning} onChange={e => set({ tuning: e.target.value })} aria-label="Tuning">
            {TUNINGS.map(t => <option key={t.tuning} value={t.tuning}>{t.name} · {t.tuning}</option>)}
            {!TUNINGS.some(t => t.tuning === st.tuning) && <option value={st.tuning}>This song · {st.tuning}</option>}
          </select></label>
          <span className="stepper" title="Shapes stay the same; the chord they sound as moves up">Capo
            <button onClick={() => set({ capo: Math.max(0, st.capo - 1) })} aria-label="Capo down">−</button><output>{st.capo}</output>
            <button onClick={() => set({ capo: Math.min(9, st.capo + 1) })} aria-label="Capo up">+</button></span>
          {shifted && <label className="check" title="Tuned down, most sheets name the shapes you finger (G shape = G). Off: names are the sounding pitch.">
            <input type="checkbox" checked={st.namesAreShapes} onChange={e => set({ namesAreShapes: e.target.checked })} /> Names are shapes</label>}
        </div>
      </header>

      <div className="cw-grid">
        <section className="panel cw-left">
          <Wheel keyName={st.key} chord={st} onKey={k => set({ key: k })} onChord={(root, suffix) => set({ root, suffix })} />
          <h3>Chords in the key of {pretty(st.key)}</h3>
          <div className="cw-keychips">
            {kc.map(c => (
              <button key={c.roman} className={`cw-keychip ${c === inKey ? 'on' : ''}`} onClick={() => set({ root: c.root, suffix: c.suffix })} title={c.fn}>
                <small>{c.roman}</small><b>{pretty(c.root)}{c.suffix === 'dim' ? '°' : c.suffix}</b>
              </button>
            ))}
          </div>
          <p className="muted small">Songs in {pretty(st.key)} mostly use these seven chords. I, IV and V are the backbone; vi is the relative minor ({pretty(kc[5].name)}), same notes, sadder home.</p>
        </section>

        <section className="panel cw-right">
          <div className="cw-title">
            <h2>{pretty(name)}</h2>
            <span className="muted">{pretty(st.root)} {q.label}{inKey ? ` · ${inKey.roman} in ${pretty(st.key)}` : ''}</span>
          </div>
          <div className="cw-qualities">
            {GROUPS.map(g => (
              <div key={g} className="cw-qgroup">
                <small className="muted">{g}</small>
                <div className="row">{QUALITIES.filter(x => x.group === g).map(x => (
                  <button key={x.suffix} className={`small ${x.suffix === st.suffix ? 'on' : ''}`} aria-pressed={x.suffix === st.suffix} onClick={() => set({ suffix: x.suffix })} title={x.label}>
                    {pretty(st.root)}{x.suffix || ''}</button>))}
                </div>
              </div>
            ))}
          </div>

          <div className="cw-facts">
            <div><small className="muted">Notes</small><p className="cw-notes">{notes.map((n, i) => <span key={i}><b>{pretty(n)}</b><small>{q.degrees[i]}</small></span>)}</p></div>
            <div><small className="muted">Formula</small><p>{q.degrees.join(' ')}</p></div>
            {q.aka.length > 0 && <div><small className="muted">Also written</small><p>{q.aka.map(a => pretty(st.root + a)).join(' · ')}</p></div>}
            <div className="wide"><small className="muted">How it sounds</small><p>{q.feel}</p></div>
          </div>
          {sounding && <p className="cw-sounds">These shapes sound as <b>{pretty(sounding)}</b>{st.capo ? ` (capo ${st.capo}${shifted && st.namesAreShapes ? ', tuned down' : ''})` : ' (tuned down)'}.</p>}

          <h3>Shapes <small className="muted">· {shapes.length ? `${shapes.length} ways to play it; tap ▶ to hear` : 'none found in this tuning'}</small></h3>
          <div className="cw-shapes">
            {shapes.map((s, i) => (
              <div key={s.frets.join(',')} className="cw-shape">
                <ChordDiagram name={pretty(name)} shape={s} size={narrow ? 108 : 128} capo={st.capo} />
                {(() => {
                  const k = shapeKey(s); const mine = (mineAll[name] ?? []).includes(k); const usual = k === usualKey;
                  return <small className="cw-usual">{[usual ? (prefs[name] ? 'my usual' : 'usual') : '', mine ? 'yours' : ''].filter(Boolean).join(' · ') || ' '}</small>;
                })()}
                <div className="row">
                  <button className="small" onClick={() => hear(s)} aria-label={`Hear shape ${i + 1}`}>▶</button>
                  <button className="small" onClick={() => set({ picked: s.frets, gridBase: s.baseFret })} title="Put this shape on the chart below, to change it">On the chart</button>
                </div>
                <div className="row">
                  {shapeKey(s) !== usualKey
                    ? <button className="small" onClick={() => makeUsual(name, shapeKey(s))} title={`Show this ${name} shape in every song by default (${tuningName})`}>★ Usual</button>
                    : prefs[name] ? <button className="small" onClick={() => makeUsual(name, null)} title="Back to the standard shape as the usual one">↺ Standard</button> : null}
                  {(mineAll[name] ?? []).includes(shapeKey(s)) && <button className="small" onClick={() => removeMine(name, shapeKey(s))} aria-label="Remove this shape from my shapes" title="Remove from my shapes">✕</button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="panel cw-namer">
        <div className="cw-namer-head">
          <h3>What's this chord? <small className="muted">{st.namerView === 'chart'
            ? 'Tap where your fingers go; it names the chord as you change it. Strings without a finger ring open: tap o above the nut to mute one (×). Drag along a fret for a barre.'
            : 'Tap frets on the neck (tap again to lift a finger, tap the string name to mute it).'}</small></h3>
          <span className="row">
            <button className={`small ${st.namerView === 'chart' ? 'on' : ''}`} aria-pressed={st.namerView === 'chart'} onClick={() => set({ namerView: 'chart' })}>Chart</button>
            <button className={`small ${st.namerView === 'neck' ? 'on' : ''}`} aria-pressed={st.namerView === 'neck'} onClick={() => set({ namerView: 'neck' })}>Whole neck</button>
          </span>
        </div>
        <div className={`cw-named ${st.namerView}`}>
          {st.namerView === 'chart'
            ? <ChordGrid picked={picked} base={st.gridBase} tuning={st.tuning} onChange={f => set({ picked: f })} onBase={b => set({ gridBase: b })} />
            : <FretPicker picked={picked} tuning={st.tuning} capo={st.capo} onChange={f => set({ picked: f })} />}
          <div className="cw-named-text" aria-live="polite">
            {!sounds ? <p className="muted">Every string is muted (×). Tap × above the nut to let a string ring open, or tap a spot for a finger.</p>
              : top ? <>
                <p className="cw-named-top"><b>{pretty(top.name)}</b></p>
                <p className="muted">{pretty(top.root)} {top.quality.label}{top.bass ? `, with ${pretty(top.bass)} in the bass` : ''}{top.complete ? '' : ' (fifth left out)'}</p>
                {topSounding && <p className="muted small">With capo {st.capo} it sounds as {pretty(topSounding)}.</p>}
                {named.length > 1 && <p className="small">Also: {named.slice(1, 6).map((n, i) => <button key={i} className="link small" onClick={() => chooseNamed(n)}>{pretty(n.name)}</button>)}</p>}
              </> : <><p className="cw-named-top"><b className="muted">?</b></p><p>{interval ? `Just two different notes, ${pretty(interval.low)} and ${pretty(interval.high)}: a ${interval.name}, not a full chord yet. Add a third note, or let more strings ring open.`
                : picked.filter(f => f >= 0).length < 2 ? 'Only one string sounds. Let more ring, or add fingers.'
                : picked.every(f => f === 0) ? 'All six strings open: no common chord name. Tap where your fingers go.'
                : 'No common chord name for these notes. Try adding or lifting a finger.'}</p></>}
            {sounds && <p className="small muted">Notes, low to high: {pickedNotes.map(n => (n ? pretty(n) : '×')).join(' ')}</p>}
            <div className="row">
              {sounds && <button className="small" onClick={() => strum(shapeMidi(picked, st.tuning, st.capo))}>▶ Hear it</button>}
              {top && <button className="small" onClick={() => chooseNamed(top)}>Show {pretty(top.root + top.quality.suffix)} above</button>}
              {sounds && <button className="small" onClick={() => set({ picked: [0, 0, 0, 0, 0, 0] })} title="Lift every finger: all strings open">Clear</button>}
            </div>
            {top && saveName && (() => {
              const k = shapeKey(pickedShape); const has = myKeys(saveName).includes(k);
              return <div className="cw-addshape">
                {has
                  ? <p className="small">✓ In your <b>{pretty(saveName)}</b> shapes: offered for {pretty(saveName)} in every song ({tuningName}).
                    {prefs[saveName] === k ? ' It is your usual one.' : <> <button className="link small" onClick={() => makeUsual(saveName, k)}>★ Make it my usual</button></>}</p>
                  : <><button className="primary small" onClick={() => addMine(saveName, k)}>＋ Add to my {pretty(saveName)} shapes</button>
                    <span className="small muted"> Offered for {pretty(saveName)} in every song, now and later ({tuningName}).</span></>}
              </div>;
            })()}
          </div>
          {sounds && st.namerView === 'neck' && <ChordDiagram name={top ? pretty(top.name) : '?'} shape={pickedShape} size={120} capo={st.capo} />}
        </div>
      </section>
    </main>
  );
}

