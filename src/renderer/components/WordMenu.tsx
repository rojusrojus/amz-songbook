import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { barBeats, isPlayed, type BarSheet } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import {
  addBar, insertRow, joinWithNext, mergeWithPrevious, removeBar, removeChord, setBarBeats, setChordAt, setChordBeat, setRowRepeat,
  setRowPlay, setRowStart, setRowStop, setSectionPlay, splitBarAt, splitRow, type Addr,
} from '../../shared/rhythmOps';
import type { WordClick } from './BarRow';
import { ChordInput } from './ChordInput';
import { ChordDiagram } from './ChordDiagram';
import { chooseShape, isBarre, shapeAt, shapeChoices, shapeKey, shapeScope, type ShapeScope } from '../../shared/shapes';
import type { VoicingContext } from '../../shared/voicings';

interface Props {
  sheet: BarSheet; at: Addr; click: WordClick; bpb: number;
  songChords: string[]; transpose: number; simplify: boolean;
  onChange: (next: BarSheet) => void;
  onRhythm: () => void;
  onClose: () => void;
  /** Stage only: start playing from this bar. */
  onPlayFrom?: (bar: number) => void;
  /** Open the row editor for this row (words, chord palette, add rows). */
  onEditRow?: () => void;
  onUndo?: () => void; onRedo?: () => void; canUndo?: boolean; canRedo?: boolean;
  /** Pick this chord's shape: here, for this part, the song, or all my songs (onPref saves that one). */
  shapes?: { ctx: VoicingContext; capo: number; onPref: (name: string, key: string | null) => void };
}

/**
 * Everything you can do where you clicked: the chord on this word (and its beat), this bar (add before/after, remove,
 * length, a bar line here) and this row (add before/after, repeat, split, join), and on the stage: play from here.
 */
export function WordMenu({ sheet, at, click, bpb, songChords, transpose, simplify, onChange, onRhythm, onClose, onPlayFrom, onEditRow, onUndo, onRedo, canUndo, canRedo, shapes }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the whole menu on screen: after it is drawn, move it up if its bottom would be cut off.
  const [lift, setLift] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect(); const over = r.bottom + lift - (window.innerHeight - 8);
    const want = Math.max(0, Math.min(over, r.top + lift - 8));
    if (Math.abs(want - lift) > 1) setLift(want);
  });
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const t = window.setTimeout(() => window.addEventListener('pointerdown', away), 0);
    window.addEventListener('keydown', esc);
    return () => { window.clearTimeout(t); window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [onClose]);

  const section = sheet.sections[at.s];
  const row = section?.rows[at.r];
  const bar = row?.bars[click.bar];
  // After an undo the clicked bar may be gone: keep the menu with just the undo buttons.
  const undoBar = (onUndo || onRedo) && (
    <span className="wm-undo">
      <button className="small" disabled={!canUndo} onClick={onUndo} aria-label="Undo" data-tip="Undo (⌘Z)">↶ Undo</button>
      <button className="small" disabled={!canRedo} onClick={onRedo} aria-label="Redo" data-tip="Redo (⇧⌘Z)">↷</button>
    </span>
  );
  if (!row || !bar) return (onUndo || onRedo) ? (
    <div className="word-menu" ref={ref} style={{ left: Math.max(8, Math.min(click.x, window.innerWidth - 380)), top: Math.max(8, click.y + 14) }} role="dialog" aria-label="Edit at this spot">
      <p className="wm-title muted small">That bar has changed. {undoBar}</p>
    </div>
  ) : null;
  const beats = barBeats(bar, bpb);
  const word = bar.lyric.slice(click.at).match(/^\S+/)?.[0] ?? '';
  const ci = bar.chords.findIndex(c => c.at === click.at);
  const chord = ci >= 0 ? bar.chords[ci] : null;
  const show = (c: string) => displayChord(c, transpose, simplify);
  const put = (name: string) => onChange(setChordAt(sheet, at, click.bar, click.at, name, bpb));
  // With undo in the menu, it stays open after a change (Esc or a click outside closes it).
  const done = (next: BarSheet) => { onChange(next); if (!onUndo) onClose(); };
  const left = Math.min(click.x, window.innerWidth - 380);
  const top = click.y + 14 - lift;
  const repeat = row.repeat ?? 1;

  return (
    <div className="word-menu" ref={ref} style={{ left: Math.max(8, left), top: Math.max(8, top) }} role="dialog" aria-label="Edit at this spot">
      <div className="wm-head">
        <p className="wm-title">{word ? <>“{word}”</> : <em>rest / held</em>} <span className="muted small">· bar {click.bar + 1} of row {at.r + 1} · {section.name || 'part'}</span></p>
        {undoBar}
      </div>
      {onPlayFrom && <button className="small primary wm-play" onClick={() => { onPlayFrom(click.bar); onClose(); }}>▶ Play from this bar</button>}

      <div className="wm-group">
        <span className="wm-label">Chord</span>
        {chord ? <>
          <span className="wm-beats"><strong>{show(chord.name)}</strong>&nbsp;on beat {Array.from({ length: beats }, (_, b) => (
            <button key={b} className={`small ${Math.floor(chord.beat) === b ? 'on' : ''}`} onClick={() => onChange(setChordBeat(sheet, at, click.bar, ci, b, bpb))} aria-label={`${chord.name} on beat ${b + 1}`}>{b + 1}</button>
          ))}</span>
          <button className="small danger" onClick={() => onChange(removeChord(sheet, at, click.bar, ci))}>Remove chord</button>
          {shapes && <ShapePicker key={`${at.s}.${at.r}.${click.bar}.${ci}.${chord.name}`} sheet={sheet} where={{ s: at.s, r: at.r, bar: click.bar, chord: ci }} name={show(chord.name)}
            own={show(chord.name) === chord.name} occ={chord.shape} sectionName={section.name || 'this part'} shapes={shapes} onChange={onChange} />}
        </> : (
          <span className="wm-chips">
            {songChords.map(c => <button key={c} className="small chip" onClick={() => put(c)}>{show(c)}</button>)}
            <ChordInput onPick={put} />
          </span>
        )}
      </div>

      <div className="wm-group">
        <span className="wm-label">Bar</span>
        <div className="wm-tiles">
          <Tile icon="+◂" label="Before" tip="Add an empty bar before this one" onClick={() => done(addBar(sheet, at, click.bar, 'before'))} />
          <Tile icon="▸+" label="After" tip="Add an empty bar after this one" onClick={() => done(addBar(sheet, at, click.bar, 'after'))} />
          <Tile icon="✕" label="Remove" tip="Remove this bar (its words and chords move to the bar before)" disabled={row.bars.length < 2} onClick={() => done(removeBar(sheet, at, click.bar, bpb))} />
          {click.at > 0 && <Tile icon="|" label="Split" tip="Start a new bar at this word" onClick={() => done(splitBarAt(sheet, at, click.bar, click.at, bpb))} />}
          {click.at === 0 && click.bar > 0 && <Tile icon="⌒" label="Join" tip="Join this bar with the bar before" onClick={() => done(mergeWithPrevious(sheet, at, click.bar, bpb))} />}
          <span className="wm-tile wm-step" data-tip="Beats in this bar (a short or long bar)">
            <span className="wm-ico"><button onClick={() => onChange(setBarBeats(sheet, at, click.bar, beats - 1, bpb))} disabled={beats <= 1} aria-label="Fewer beats in this bar">−</button><output aria-label="Beats in this bar">{beats}</output><button onClick={() => onChange(setBarBeats(sheet, at, click.bar, beats + 1, bpb))} disabled={beats >= 8} aria-label="More beats in this bar">+</button></span>
            <span className="wm-tl">Beats</span>
          </span>
        </div>
      </div>

      <div className="wm-group">
        <span className="wm-label">Row</span>
        <div className="wm-tiles">
          <Tile icon="+▴" label="Before" tip="Add a new row before this one" onClick={() => done(insertRow(sheet, at, 'before'))} />
          <Tile icon="+▾" label="After" tip="Add a new row after this one" onClick={() => done(insertRow(sheet, at, 'after'))} />
          {click.bar > 0 && <Tile icon="✂" label="Split" tip="Start a new row from this bar" onClick={() => done(splitRow(sheet, at, click.bar))} />}
          {at.r < section.rows.length - 1 && <Tile icon="⤓" label="Join" tip="Join this row with the next one" onClick={() => done(joinWithNext(sheet, at))} />}
          <span className="wm-tile wm-step" data-tip="How many times this row is played">
            <span className="wm-ico"><button onClick={() => onChange(setRowRepeat(sheet, at, repeat - 1))} disabled={repeat <= 1} aria-label="Fewer row repeats">−</button><output>×{repeat}</output><button onClick={() => onChange(setRowRepeat(sheet, at, repeat + 1))} aria-label="More row repeats">+</button></span>
            <span className="wm-tl">Repeat</span>
          </span>
        </div>
        <div className="wm-tiles">
          <Tile icon="⏭" label="Skip" on={!isPlayed(row, section)} tip={isPlayed(row, section) ? "Don't play this row: it stays on the page, playback goes past it" : 'Skipped: click to play this row again'}
            aria={isPlayed(row, section) ? "Don't play this row" : 'Play this row'}
            onClick={() => onChange(isPlayed(row, section) ? setRowPlay(sheet, at, false) : setRowPlay(sheet, at, section.play === false ? undefined : true))} />
          <Tile icon="▶|" label="Start" on={!!row.start} tip={row.start ? 'The song starts here: click to remove' : 'The song starts here: rows above are shown but not played'}
            aria={row.start ? 'Remove the song start' : 'Song starts here'} onClick={() => onChange(setRowStart(sheet, at, !row.start))} />
          <Tile icon="⏹" label="Stop" on={!!row.stop} tip={row.stop ? 'Playback stops after this row: click to remove' : 'Stop playback when this row ends'}
            aria={row.stop ? 'Remove the stop' : 'Stop after this row'} onClick={() => onChange(setRowStop(sheet, at, !row.stop))} />
          <Tile icon="⏭⏭" label="Skip part" on={section.play === false} tip={section.play === false ? `${section.name || 'This part'} is skipped: click to play it again` : `Don't play ${section.name || 'this part'}: the whole part stays on the page, playback goes past it`}
            aria={section.play === false ? `Play ${section.name || 'this part'}` : `Don't play ${section.name || 'this part'}`} onClick={() => onChange(setSectionPlay(sheet, at.s, section.play === false))} />
        </div>
      </div>

      <div className="wm-group wm-more">
        {onEditRow && <Tile icon="✎" label="Edit row" tip="Edit this row's words and chords" onClick={() => { onEditRow(); onClose(); }} />}
        <Tile icon="♩" label="Rhythm" tip="Open the rhythm editor for this row: drag chords onto beats" onClick={() => { onRhythm(); onClose(); }} />
      </div>
    </div>
  );
}

/** A clear button: a symbol, a short name under it, and what it does on hover. */
export function Tile({ icon, label, tip, onClick, on, disabled, aria }: { icon: string; label: string; tip: string; onClick: () => void; on?: boolean; disabled?: boolean; aria?: string }) {
  return (
    <button className={`wm-tile ${on ? 'on' : ''}`} onClick={onClick} disabled={disabled} data-tip={tip} aria-label={aria ?? tip} aria-pressed={on === undefined ? undefined : on}>
      <span className="wm-ico" aria-hidden="true">{icon}</span>
      <span className="wm-tl">{label}</span>
    </button>
  );
}

const SCOPES: { id: ShapeScope; label: (part: string) => string; tip: string }[] = [
  { id: 'here', label: () => 'This chord', tip: 'Only this chord here' },
  { id: 'part', label: p => p, tip: 'Every time this chord comes in this part' },
  { id: 'song', label: () => 'Song', tip: 'Every time this chord comes in this song' },
  { id: 'all', label: () => 'All songs', tip: 'My shape for this chord in every song (same tuning), unless a song has its own' },
];

/** The shapes of one chord as small diagrams; pick where the choice applies, then click a shape. */
function ShapePicker({ sheet, where, name, own, occ, sectionName, shapes, onChange }: {
  sheet: BarSheet; where: { s: number; r: number; bar: number; chord: number }; name: string; own: boolean; occ?: string; sectionName: string;
  shapes: NonNullable<Props['shapes']>; onChange: (next: BarSheet) => void;
}) {
  const { ctx } = shapes;
  const section = sheet.sections[where.s];
  const src = own ? { occ, section } : {};
  const from = shapeScope(name, ctx, src);
  const [scope, setScope] = useState<ShapeScope>(from === 'default' ? 'here' : from);
  const cur = shapeAt(name, ctx, src);
  const opts = shapeChoices(name, ctx);
  if (cur && !opts.some(o => shapeKey(o) === shapeKey(cur))) opts.unshift(cur); // a shape typed into the sheet
  if (opts.length < 2) return null;
  // A transposed view: the chord's own and its part's choices belong to the written chord, so only song or all songs.
  const scopes = own ? SCOPES : SCOPES.filter(x => x.id === 'song' || x.id === 'all');
  const pick = (o: (typeof opts)[number]) => {
    const r = chooseShape(sheet, ctx, name, o, scope, where);
    if (r.sheet !== sheet) onChange(r.sheet);
    if (scope === 'all') shapes.onPref(name, r.pref ?? null);
  };
  return (
    <div className="wm-shapes">
      <span className="wm-scope" role="group" aria-label="Shape for">
        <span className="muted small">Shape for</span>
        {scopes.map(x => <button key={x.id} className={`small chip ${scope === x.id ? 'on' : ''}`} aria-pressed={scope === x.id} onClick={() => setScope(x.id)} data-tip={x.tip}>{x.label(sectionName)}</button>)}
      </span>
      <div className="wm-shape-list">
        {opts.map((o, k) => {
          const on = !!cur && shapeKey(o) === shapeKey(cur);
          const kind = isBarre(o) ? `barre, fret ${Math.min(...o.frets.filter(f => f > 0))}` : o.frets.some(f => f === 0) ? 'open' : `fret ${Math.min(...o.frets.filter(f => f > 0))}`;
          return (
            <button key={shapeKey(o)} className={`wm-shape ${on ? 'on' : ''}`} onClick={() => pick(o)} aria-pressed={on} aria-label={`${name} shape ${k + 1}: ${kind}`} data-tip={`${kind}${on ? ` · shown now (${from === 'default' ? 'usual' : from === 'here' ? 'this chord' : from === 'part' ? sectionName : from === 'song' ? 'song' : 'all songs'})` : ''}`}>
              <ChordDiagram name="" shape={o} size={64} capo={shapes.capo} />
              <span className="wm-shape-kind">{kind.replace(/, fret \d+/, '')}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
