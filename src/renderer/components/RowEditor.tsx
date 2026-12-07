import { useEffect, useRef, useState } from 'react';
import { useClickAway } from '../useClickAway';
import { isPlayed, rowText, type BarSheet } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import { ChordInput } from './ChordInput';
import { insertRow, removeRow, replaceRow, setChordAt, setRowPlay, setRowRepeat, setRowStart, setRowStop, type Addr } from '../../shared/rhythmOps';
import { BarRow } from './BarRow';

interface Props {
  sheet: BarSheet; at: Addr; bpb: number;
  songChords: string[]; transpose: number; simplify: boolean;
  onChange: (next: BarSheet, focus?: Addr) => void;
  onRhythm: () => void;
  onClose: () => void;
  onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean;
}

/**
 * Edit one row: its words and chords as bar notation, a chord palette (pick a chord, then click a word),
 * add a row before/after, delete it, repeat it.
 */
export function RowEditor({ sheet, at, bpb, songChords, transpose, simplify, onChange, onRhythm, onClose, onUndo, onRedo, canUndo, canRedo }: Props) {
  const section = sheet.sections[at.s];
  const row = section?.rows[at.r];
  // An empty row (no words, no chords) starts with an empty field so typing fills it.
  const asText = (r: typeof row) => (!r ? '' : r.bars.every(b => !b.lyric && !b.chords.length) && !r.pickup ? '' : rowText(r, bpb));
  const [text, setText] = useState(asText(row));
  const [chord, setChord] = useState<string | null>(null);
  const focusText = useRef(false);
  const textRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusText.current) { focusText.current = false; textRef.current?.focus(); } }, [at.s, at.r]);
  // Typed but not applied yet: only then does leaving the field apply it (never a stale copy of a row changed elsewhere).
  const dirty = useRef(false);
  // The field shows the row being edited from the very render that switches rows (not one render later), so typing
  // right after "+ Row after" never lands in the previous row's text.
  const [shownFor, setShownFor] = useState({ s: at.s, r: at.r, row });
  if (shownFor.s !== at.s || shownFor.r !== at.r || shownFor.row !== row) {
    setShownFor({ s: at.s, r: at.r, row }); setText(asText(row)); dirty.current = false;
  }
  const applyText = () => { if (dirty.current && text.trim() && text !== asText(row)) { dirty.current = false; onChange(replaceRow(sheet, at, text, bpb)); } };
  const panelRef = useRef<HTMLElement>(null);
  useClickAway(panelRef, onClose);
  if (!row) return null;
  const show = (c: string) => displayChord(c, transpose, simplify);
  // A new row starts with 2 empty bars; the cursor goes to its text so the words can be typed right away.
  const addRow = (where: 'before' | 'after') => {
    focusText.current = true;
    onChange(insertRow(sheet, at, where), { s: at.s, r: where === 'before' ? at.r : at.r + 1 });
  };

  return (
    <section ref={panelRef} className="row-editor" aria-label="Row editor">
      <header className="row between">
        <strong>Row {at.r + 1} · {section.name || 'Part'}</strong>
        <div className="row">
          <button className="small" disabled={!canUndo} onClick={onUndo} title="Undo (⌘Z)">↶ Undo</button>
          <button className="small" disabled={!canRedo} onClick={onRedo} title="Redo (⇧⌘Z)">↷ Redo</button>
          <button className="small" onClick={onClose} aria-label="Close row editor">✕</button>
        </div>
      </header>

      <div className={`re-preview ${chord ? 'placing' : ''}`}>
        <BarRow row={row} bpb={bpb} transpose={transpose} simplify={simplify} showChords
          skipped={!isPlayed(row, section)} onWord={chord ? w => { onChange(setChordAt(sheet, at, w.bar, w.at, chord, bpb)); } : undefined} />
      </div>

      <div className="re-chords">
        <span className="muted small">{chord ? <>Click a word to put <strong>{show(chord)}</strong> there ·</> : 'Add a chord: pick one, then click a word ·'}</span>
        {songChords.map(c => <button key={c} className={`small chip ${chord === c ? 'on' : ''}`} onClick={() => setChord(chord === c ? null : c)} aria-pressed={chord === c}>{show(c)}</button>)}
        <ChordInput onPick={setChord} />
        {chord && <button className="small" onClick={() => setChord(null)}>Done</button>}
      </div>

      <label className="re-text">Words and chords (bar notation)
        <input ref={textRef} className="mono" value={text} onChange={e => { setText(e.target.value); dirty.current = true; }} spellCheck={false}
          placeholder="| words of the first bar | more words |"
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); dirty.current = true; applyText(); } }}
          onBlur={applyText} aria-label="Row in bar notation" />
        <small className="muted"><code>|</code> bar line · <code>[G]</code> chord · <code>[D@3]</code> on beat 3 · <code>-</code> rest · words before the first <code>|</code> are sung before the bar line · Enter applies</small>
      </label>

      <div className="row re-actions">
        <button className="small" onClick={() => addRow('before')}>+ Row before</button>
        <button className="small" onClick={() => addRow('after')}>+ Row after</button>
        <span className="stepper mini" title="Play this row more than once"><button onClick={() => onChange(setRowRepeat(sheet, at, (row.repeat ?? 1) - 1))} aria-label="Fewer row repeats">−</button><output>×{row.repeat ?? 1}</output><button onClick={() => onChange(setRowRepeat(sheet, at, (row.repeat ?? 1) + 1))} aria-label="More row repeats">+</button></span>
        <button className="small" onClick={onRhythm}>Rhythm editor…</button>
        <button className={`small ${row.start ? 'on' : ''}`} onClick={() => onChange(setRowStart(sheet, at, !row.start))} data-tip="The song begins here: rows above are shown but not played">{row.start ? '▶ Remove start' : '▶ Song starts here'}</button>
        <button className={`small ${row.stop ? 'on' : ''}`} onClick={() => onChange(setRowStop(sheet, at, !row.stop))} data-tip="Playback ends when this row finishes">{row.stop ? '⏹ Remove stop' : '⏹ Stop after this row'}</button>
        {isPlayed(row, section)
          ? <button className="small" onClick={() => onChange(setRowPlay(sheet, at, false))} data-tip="Shown, but playback goes past it">⏭ Don't play</button>
          : <button className="small" onClick={() => onChange(setRowPlay(sheet, at, true))}>▶ Play this row</button>}
        <button className="small danger" onClick={() => { if (confirm('Delete this row?')) { onChange(removeRow(sheet, at)); onClose(); } }}>Delete row</button>
      </div>
    </section>
  );
}
