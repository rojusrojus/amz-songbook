import { useEffect, useRef } from 'react';
import { barBeats, isPlayed, type BarSheet } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import {
  addBar, insertRow, joinWithNext, mergeWithPrevious, removeBar, removeChord, setBarBeats, setChordAt, setChordBeat, setRowRepeat,
  setRowPlay, setRowStart, setRowStop, setSectionPlay, splitBarAt, splitRow, type Addr,
} from '../../shared/rhythmOps';
import type { WordClick } from './BarRow';
import { ChordInput } from './ChordInput';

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
}

/**
 * Everything you can do where you clicked: the chord on this word (and its beat), this bar (add before/after, remove,
 * length, a bar line here) and this row (add before/after, repeat, split, join), and on the stage: play from here.
 */
export function WordMenu({ sheet, at, click, bpb, songChords, transpose, simplify, onChange, onRhythm, onClose, onPlayFrom, onEditRow, onUndo, onRedo, canUndo, canRedo }: Props) {
  const ref = useRef<HTMLDivElement>(null);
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
  const top = Math.min(click.y + 14, window.innerHeight - 470);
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
        </> : (
          <span className="wm-chips">
            {songChords.map(c => <button key={c} className="small chip" onClick={() => put(c)}>{show(c)}</button>)}
            <ChordInput onPick={put} />
          </span>
        )}
      </div>

      <div className="wm-group">
        <span className="wm-label">Bar</span>
        <button className="small" onClick={() => done(addBar(sheet, at, click.bar, 'before'))}>+ Bar before</button>
        <button className="small" onClick={() => done(addBar(sheet, at, click.bar, 'after'))}>+ Bar after</button>
        <button className="small" disabled={row.bars.length < 2} onClick={() => done(removeBar(sheet, at, click.bar, bpb))}>− Remove bar</button>
        <select className="small-select" value={beats} aria-label="Beats in this bar" onChange={e => onChange(setBarBeats(sheet, at, click.bar, Number(e.target.value), bpb))}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map(n => <option key={n} value={n}>{n} beat{n > 1 ? 's' : ''}</option>)}
        </select>
        {click.at > 0 && <button className="small" onClick={() => done(splitBarAt(sheet, at, click.bar, click.at, bpb))}>| New bar starts here</button>}
        {click.at === 0 && click.bar > 0 && <button className="small" onClick={() => done(mergeWithPrevious(sheet, at, click.bar, bpb))}>Join with the bar before</button>}
      </div>

      <div className="wm-group">
        <span className="wm-label">Row</span>
        <button className="small" onClick={() => done(insertRow(sheet, at, 'before'))}>+ Row before</button>
        <button className="small" onClick={() => done(insertRow(sheet, at, 'after'))}>+ Row after</button>
        <span className="stepper mini" title="Play this row more than once"><button onClick={() => onChange(setRowRepeat(sheet, at, repeat - 1))} aria-label="Fewer row repeats">−</button><output>×{repeat}</output><button onClick={() => onChange(setRowRepeat(sheet, at, repeat + 1))} aria-label="More row repeats">+</button></span>
        {click.bar > 0 && <button className="small" onClick={() => done(splitRow(sheet, at, click.bar))}>✂ New row from this bar</button>}
        {at.r < section.rows.length - 1 && <button className="small" onClick={() => done(joinWithNext(sheet, at))}>Join with next row</button>}
        {isPlayed(row, section)
          ? <button className="small" onClick={() => onChange(setRowPlay(sheet, at, false))} data-tip="Shown, but playback goes past it">⏭ Don't play this row</button>
          : <button className="small" onClick={() => onChange(setRowPlay(sheet, at, section.play === false ? undefined : true))}>▶ Play this row</button>}
        {row.start
          ? <button className="small on" onClick={() => onChange(setRowStart(sheet, at, false))}>▶ Remove start</button>
          : <button className="small" onClick={() => onChange(setRowStart(sheet, at, true))} data-tip="The song begins here: rows above are shown but not played">▶ Song starts here</button>}
        {row.stop
          ? <button className="small on" onClick={() => onChange(setRowStop(sheet, at, false))}>⏹ Remove stop</button>
          : <button className="small" onClick={() => onChange(setRowStop(sheet, at, true))} data-tip="Playback ends when this row finishes">⏹ Stop after this row</button>}
        {section.play === false
          ? <button className="small" onClick={() => onChange(setSectionPlay(sheet, at.s, true))}>▶ Play {section.name || 'this part'}</button>
          : <button className="small" onClick={() => onChange(setSectionPlay(sheet, at.s, false))} data-tip="The whole section is shown but not played">⏭ Don't play {section.name || 'this part'}</button>}
      </div>

      <div className="wm-group">
        {onEditRow && <button className="small" onClick={() => { onEditRow(); onClose(); }}>✎ Edit row…</button>}
        <button className="small" onClick={() => { onRhythm(); onClose(); }}>♩ Rhythm editor…</button>
      </div>
    </div>
  );
}
