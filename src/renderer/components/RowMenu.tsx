import { useEffect, useRef } from 'react';

interface Props {
  x: number; y: number;
  rowNo: number; // 1-based, for labels
  rowLabel: string; sectionName: string;
  played: boolean; start: boolean; stop: boolean;
  /** Why editing items are off: locked, or playing. Empty: editing allowed. */
  editBlock: string;
  canPlay: boolean;
  onPlay: () => void; onLoopRow: () => void; onLoopSection: () => void;
  onPlayed: (on: boolean) => void; onStart: (on: boolean) => void; onStop: (on: boolean) => void;
  onEdit: () => void; onRhythm: () => void;
  onClose: () => void;
}

/** Everything for one row, from its ⋯ button: play, loop, and (when editing is allowed) play/skip, start, stop, edit. */
export function RowMenu(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(p.onClose); close.current = p.onClose;
  useEffect(() => {
    const away = (e: PointerEvent) => { const t = e.target as HTMLElement; if (!ref.current?.contains(t) && !t.closest?.('.row-more')) close.current(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    const t = window.setTimeout(() => window.addEventListener('pointerdown', away, true), 0);
    window.addEventListener('keydown', esc);
    return () => { window.clearTimeout(t); window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', esc); };
  }, []);
  const act = (f: () => void) => () => { f(); close.current(); };
  const off = !!p.editBlock;
  return (
    <div className="word-menu row-menu" ref={ref} role="dialog" aria-label={`Row ${p.rowNo}`}
      style={{ left: Math.max(8, Math.min(p.x, window.innerWidth - 300)), top: Math.max(8, Math.min(p.y + 10, window.innerHeight - 330)) }}>
      <p className="wm-title muted small">{p.rowLabel}</p>
      <div className="rm-items">
        <button className="small" disabled={!p.canPlay} onClick={act(p.onPlay)}>▶ Play from here</button>
        <button className="small" disabled={!p.canPlay} onClick={act(p.onLoopRow)} data-tip="Plays this row over and over until you stop or turn the loop off">🔁 Loop this row</button>
        <button className="small" disabled={!p.canPlay} onClick={act(p.onLoopSection)}>🔁 Loop {p.sectionName || 'this section'}</button>
      </div>
      <div className="rm-items">
        {p.played
          ? <button className="small" disabled={off} onClick={act(() => p.onPlayed(false))} data-tip="Shown, but playback goes past it">⏭ Don't play this row</button>
          : <button className="small" disabled={off} onClick={act(() => p.onPlayed(true))}>▶ Play this row</button>}
        <button className={`small ${p.start ? 'on' : ''}`} disabled={off} onClick={act(() => p.onStart(!p.start))}>{p.start ? '▶ Remove start' : '▶ Song starts here'}</button>
        <button className={`small ${p.stop ? 'on' : ''}`} disabled={off} onClick={act(() => p.onStop(!p.stop))}>{p.stop ? '⏹ Remove stop' : '⏹ Stop after this row'}</button>
        <button className="small" disabled={off} onClick={act(p.onEdit)} aria-label={`Edit row ${p.rowNo} (menu)`}>✎ Edit row</button>
        <button className="small" disabled={off} onClick={act(p.onRhythm)} aria-label={`Rhythm editor for row ${p.rowNo}`}>♩ Rhythm</button>
      </div>
      {off && <p className="muted small">{p.editBlock}</p>}
    </div>
  );
}
