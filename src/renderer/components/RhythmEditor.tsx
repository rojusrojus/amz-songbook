import { useRef, useState } from 'react';
import { useClickAway } from '../useClickAway';
import { barBeats, type BarSheet } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import { ChordInput } from './ChordInput';
import {
  addBar, addChord, insertInstrumental, joinWithNext, moveChord, removeBar, removeChord, setBarBeats, setPickupBeats,
  setRowRepeat, setSectionRepeat, shiftLyricStart, splitRow, type Addr,
} from '../../shared/rhythmOps';

interface Props {
  sheet: BarSheet;
  at: Addr;
  bpb: number;
  transpose: number;
  simplify: boolean;
  onChange: (next: BarSheet) => void;
  onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean;
  onClose?: () => void;
}

/**
 * Rhythm editor for one row: each bar is a grid of beats with its chords and words.
 * Drag a chord to another beat or bar; drag the ⇔ handle (or use ‹ ›) to move where a bar's words start.
 */
export function RhythmEditor({ sheet, at, bpb, transpose, simplify, onChange, onUndo, onRedo, canUndo, canRedo, onClose }: Props) {
  const section = sheet.sections[at.s];
  const row = section?.rows[at.r];
  const [drag, setDrag] = useState<{ bar: number; chord: number; x: number; y: number } | null>(null);
  const [over, setOver] = useState<{ bar: number; beat: number } | null>(null);
  const [instrFrom, setInstrFrom] = useState<string>('');
  const lyricDrag = useRef<{ bar: number; x: number } | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  useClickAway(panelRef, () => onClose?.());
  if (!row) return null;
  const show = (c: string) => displayChord(c, transpose, simplify);

  const cellAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-cell]');
    return el ? { bar: Number(el.dataset.bar), beat: Number(el.dataset.beat) } : null;
  };
  const [adding, setAdding] = useState<{ bar: number; beat: number } | null>(null);
  const askChord = (bar: number, beat: number) => setAdding({ bar, beat });

  return (
    <section ref={panelRef} className="rhythm" aria-label="Rhythm editor">
      <header className="row between">
        <strong>Rhythm · {section.name || 'Part'} · row {at.r + 1}</strong>
        <div className="row">
          <button className="small" disabled={!canUndo} onClick={onUndo} title="Undo (⌘Z)">↶ Undo</button>
          <button className="small" disabled={!canRedo} onClick={onRedo} title="Redo (⇧⌘Z)">↷ Redo</button>
          {onClose && <button className="small" onClick={onClose} aria-label="Close rhythm editor">✕</button>}
        </div>
      </header>

      {row.pickup && (
        <p className="small">Pickup “{row.pickup.text.trim()}” is sung in the last
          <span className="stepper mini"><button onClick={() => onChange(setPickupBeats(sheet, at, row.pickup!.beats - 1))} aria-label="Shorter pickup">−</button><output>{row.pickup.beats}</output><button onClick={() => onChange(setPickupBeats(sheet, at, row.pickup!.beats + 1))} aria-label="Longer pickup">+</button></span>
          beat{row.pickup.beats > 1 ? 's' : ''} before the bar line.</p>
      )}

      <div className="rh-bars"
        onPointerMove={e => { if (drag) { setDrag({ ...drag, x: e.clientX, y: e.clientY }); setOver(cellAt(e.clientX, e.clientY)); } }}
        onPointerUp={e => {
          if (drag) { const c = cellAt(e.clientX, e.clientY); if (c) onChange(moveChord(sheet, at, { bar: drag.bar, chord: drag.chord }, c, bpb)); }
          setDrag(null); setOver(null);
        }}>
        {row.bars.map((b, bi) => {
          const beats = barBeats(b, bpb);
          return (
            <div key={bi} className={`rh-bar ${b.lyric ? '' : 'rest'}`}>
              <div className="rh-bar-head">
                <span className="muted small">bar {bi + 1}</span>
                <select value={beats} aria-label={`Beats in bar ${bi + 1}`} onChange={e => onChange(setBarBeats(sheet, at, bi, Number(e.target.value), bpb))}>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map(n => <option key={n} value={n}>{n} beat{n > 1 ? 's' : ''}</option>)}
                </select>
              </div>
              <div className="rh-grid" style={{ gridTemplateColumns: `repeat(${beats}, 1fr)` }}>
                {Array.from({ length: beats }, (_, beat) => {
                  const chordsHere = b.chords.map((c, ci) => ({ c, ci })).filter(({ c }) => Math.floor(c.beat) === beat);
                  return (
                    <div key={beat} className={`rh-cell ${over?.bar === bi && over.beat === beat ? 'over' : ''}`} data-cell data-bar={bi} data-beat={beat}
                      onDoubleClick={() => askChord(bi, beat)} title={`Beat ${beat + 1} — double-click to add a chord`}>
                      <span className="rh-beat">{beat + 1}</span>
                      {adding?.bar === bi && adding.beat === beat && (
                        <ChordInput autoFocus onCancel={() => setAdding(null)} onPick={n => { onChange(addChord(sheet, at, bi, beat, n, bpb)); setAdding(null); }} />
                      )}
                      {chordsHere.length === 0 && !adding && <button className="rh-add" onClick={() => askChord(bi, beat)} aria-label={`Add a chord on beat ${beat + 1} of bar ${bi + 1}`}>+</button>}
                      {chordsHere.map(({ c, ci }) => (
                        <span key={ci} className={`rh-chip ${drag?.bar === bi && drag.chord === ci ? 'dragging' : ''}`}
                          onPointerDown={e => { e.preventDefault(); (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); setDrag({ bar: bi, chord: ci, x: e.clientX, y: e.clientY }); }}
                          aria-label={`${c.name} on beat ${beat + 1}; drag to move`}>
                          {show(c.name)}
                          <button className="rh-x" onPointerDown={e => e.stopPropagation()} onClick={() => onChange(removeChord(sheet, at, bi, ci))} aria-label={`Remove ${c.name}`}>×</button>
                        </span>
                      ))}
                    </div>
                  );
                })}
              </div>
              <div className="rh-words">
                <span className="rh-handle" title="Drag left or right to move where this bar's words start"
                  onPointerDown={e => { lyricDrag.current = { bar: bi, x: e.clientX }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
                  onPointerUp={e => {
                    const d = lyricDrag.current; lyricDrag.current = null;
                    if (!d) return;
                    const steps = Math.round((e.clientX - d.x) / 40);
                    let next = sheet;
                    for (let k = 0; k < Math.abs(steps); k++) next = shiftLyricStart(next, at, d.bar, steps > 0 ? 1 : -1);
                    if (next !== sheet) onChange(next);
                  }}>⇔</span>
                <button className="small" onClick={() => onChange(shiftLyricStart(sheet, at, bi, -1))} title="Start this bar's words one word earlier" aria-label={`Bar ${bi + 1}: words start a word earlier`}>‹</button>
                <span className="rh-lyric">{b.lyric.trim() || <em className="muted">rest / held</em>}</span>
                <button className="small" onClick={() => onChange(shiftLyricStart(sheet, at, bi, 1))} title="Start this bar's words one word later" aria-label={`Bar ${bi + 1}: words start a word later`}>›</button>
              </div>
              <div className="rh-bar-actions">
                <button className="small" onClick={() => onChange(addBar(sheet, at, bi, 'before'))} aria-label={`Add a bar before bar ${bi + 1}`}>+◂</button>
                <button className="small" onClick={() => onChange(addBar(sheet, at, bi, 'after'))} aria-label={`Add a bar after bar ${bi + 1}`}>▸+</button>
                <button className="small" disabled={row.bars.length < 2} onClick={() => onChange(removeBar(sheet, at, bi, bpb))} aria-label={`Remove bar ${bi + 1}`}>−</button>
                {bi > 0 && <button className="small" onClick={() => onChange(splitRow(sheet, at, bi))} title="Start a new row at this bar" aria-label={`Split the row at bar ${bi + 1}`}>✂</button>}
              </div>
            </div>
          );
        })}
      </div>
      {drag && <span className="rh-ghost" style={{ left: drag.x, top: drag.y }}>{show(row.bars[drag.bar].chords[drag.chord]?.name ?? '')}</span>}

      <div className="row rh-row-actions">
        <span className="stepper mini" title="Play this row more than once"><button onClick={() => onChange(setRowRepeat(sheet, at, (row.repeat ?? 1) - 1))} aria-label="Fewer row repeats">−</button><output>row ×{row.repeat ?? 1}</output><button onClick={() => onChange(setRowRepeat(sheet, at, (row.repeat ?? 1) + 1))} aria-label="More row repeats">+</button></span>
        <span className="stepper mini" title="Play the whole section more than once"><button onClick={() => onChange(setSectionRepeat(sheet, at.s, (section.repeat ?? 1) - 1))} aria-label="Fewer section repeats">−</button><output>{section.name || 'section'} ×{section.repeat ?? 1}</output><button onClick={() => onChange(setSectionRepeat(sheet, at.s, (section.repeat ?? 1) + 1))} aria-label="More section repeats">+</button></span>
        <button className="small" disabled={at.r >= section.rows.length - 1} onClick={() => onChange(joinWithNext(sheet, at))}>Join with next row</button>
        <label className="small">Instrumental row after:
          <select value={instrFrom} onChange={e => setInstrFrom(e.target.value)} aria-label="Chords for the instrumental row">
            <option value="">4 empty bars</option>
            {sheet.sections.map((s, i) => <option key={i} value={i}>chords of {s.name || `part ${i + 1}`}</option>)}
          </select>
        </label>
        <button className="small" onClick={() => onChange(insertInstrumental(sheet, at, instrFrom === '' ? null : Number(instrFrom)))}>Insert</button>
      </div>
      <p className="muted small">Drag a chord to another beat · + on an empty beat adds a chord · ⇔ moves where a bar's words start.</p>
    </section>
  );
}
