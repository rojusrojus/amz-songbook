import { useEffect, useRef, useState } from 'react';
import type { ChordAt } from '../../shared/bars';
import type { ChordShape } from '../../shared/model';
import type { VoicingContext } from '../../shared/voicings';
import { voicingFor } from '../../shared/voicings';
import { ChordDiagram } from './ChordDiagram';
import { setChordTipApi } from './chordTip';

/** Stepping through a chord's shapes from the popup: `step` saves the next/previous shape for that chord in that one
 *  spot (`at`) and returns it (null: none). */
export type ChordSpot = ChordAt | { s: number; r: number; bar: number; chord: number };
export interface ShapeStepper { step: (name: string, current: ChordShape | null, dir: 1 | -1, spot?: ChordSpot) => { shape: ChordShape; spot: ChordSpot } | null }

/**
 * The diagram popup for chord names in the lyrics: on hover with a mouse or trackpad (when `hover`), and on a tap
 * or click (the iPad has no hover). Tapping the same chord again, or anywhere else, closes it.
 * With `shapes`, a tapped/clicked popup has ‹ › on its sides (and ← / → on the keyboard) to step through the chord's
 * shapes; each step is saved for that one chord in that spot, so it keeps the last one (other places keep theirs).
 * Without `shapes`, a clicked popup says why (`shapesOff`), so the missing arrows are explained.
 */
export function ChordHover({ ctx, capo, size = 150, hover = true, shapes, shapesOff, onAddShape }: { ctx: VoicingContext; capo: number; size?: number; hover?: boolean; shapes?: ShapeStepper; shapesOff?: string | null; onAddShape?: (name: string) => void }) {
  const [tip, setTip] = useState<{ name: string; x: number; y: number; tapped: boolean; shape?: ChordShape | null; at?: ChordSpot } | null>(null);
  const tipRef = useRef(tip); tipRef.current = tip;
  const timer = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setChordTipApi({
      hover,
      show: (name, el, tapped, shape, at) => {
        window.clearTimeout(timer.current);
        const t = tipRef.current;
        if (tapped && t?.tapped && t.name === name && t.at === at) { setTip(null); return; } // tap again: close
        if (!tapped && t?.tapped) return; // a tapped diagram stays until closed
        const r = el.getBoundingClientRect();
        const open = () => setTip({ name, x: r.left + r.width / 2, y: r.top, tapped, shape, at });
        if (tapped) open(); else timer.current = window.setTimeout(open, 120);
      },
      hide: onlyHover => { window.clearTimeout(timer.current); if (!onlyHover || !tipRef.current?.tapped) setTip(null); },
    });
    return () => setChordTipApi(null);
  }, [hover]);
  useEffect(() => {
    if (!tip?.tapped) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setTip(null); };
    const t = window.setTimeout(() => document.addEventListener('pointerdown', away), 0);
    return () => { window.clearTimeout(t); document.removeEventListener('pointerdown', away); };
  }, [tip?.tapped, tip?.name]);
  const shown = tip ? (tip.shape ?? voicingFor(tip.name, ctx)) : null;
  const step = (dir: 1 | -1) => {
    if (!tip || !shapes) return;
    const next = shapes.step(tip.name, shown, dir, tip.at);
    // The song is read again after a save, so keep the spot (part, row, bar, chord) rather than the old chord.
    if (next) setTip({ ...tip, shape: next.shape, at: next.spot });
  };
  const stepRef = useRef(step); stepRef.current = step;
  const canStep = !!tip?.tapped && !!shapes;
  // ← / → step the shapes while a clicked diagram is open (before the stage sees them as previous/next line); Esc closes.
  useEffect(() => {
    if (!canStep) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') stepRef.current(e.key === 'ArrowLeft' ? -1 : 1);
      else if (e.key === 'Escape') setTip(null);
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [canStep]);
  if (!tip) return null;
  const why = tip.tapped && !shapes && shapesOff ? shapesOff : null;
  const pad = canStep ? 40 : 0; // room for ‹ ›
  const w = size + pad * 2;
  const add = tip.tapped && onAddShape ? onAddShape : null;
  const h = size * 1.45 + (why ? 56 : 0) + (add ? 28 : 0); // the note and link under the diagram
  const above = tip.y > h + 24;
  const left = Math.max(8, Math.min(window.innerWidth - w - 24, tip.x - w / 2 - 8));
  const top = above ? tip.y - h - 16 : tip.y + 36;
  const tipText = 'Other shape for this chord, here only · ← / →';
  return (
    <div ref={box} className={`chord-hover ${canStep ? 'stepping' : ''} ${why || add ? 'with-why' : ''}`} style={{ left, top }} role={canStep ? 'dialog' : 'tooltip'} onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} aria-label={canStep ? `${tip.name} shapes` : undefined}>
      {canStep && <button className="shape-arrow" onClick={() => step(-1)} aria-label={`Previous ${tip.name} shape`} title={tipText}>‹</button>}
      <div className="hover-col">
        <ChordDiagram name={tip.name} shape={shown} size={size} capo={capo} />
        {why && <p className="hover-why" style={{ maxWidth: size }}>{why}</p>}
        {add && <button className="link small hover-add" onClick={() => add(tip.name)} title={`Draw your own ${tip.name} shape in the Chord wheel; it's offered in every song`}>＋ My shape</button>}
      </div>
      {canStep && <button className="shape-arrow" onClick={() => step(1)} aria-label={`Next ${tip.name} shape`} title={tipText}>›</button>}
    </div>
  );
}
