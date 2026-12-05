import { useEffect, useRef } from 'react';
import { Tile } from './WordMenu';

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
      <div className="rm-tiles">
        <Tile icon="▶" label="Play" tip="Play from this row" aria="Play from here" disabled={!p.canPlay} onClick={act(p.onPlay)} />
        <Tile icon="🔁" label="Loop row" tip="Play this row over and over until you stop or turn the loop off" aria="Loop this row" disabled={!p.canPlay} onClick={act(p.onLoopRow)} />
        <Tile icon="🔁" label={`Loop ${p.sectionName || 'part'}`} tip={`Play ${p.sectionName || 'this section'} over and over`} aria={`Loop ${p.sectionName || 'this section'}`} disabled={!p.canPlay} onClick={act(p.onLoopSection)} />
      </div>
      <div className="rm-tiles">
        <Tile icon="⏭" label="Skip" on={!p.played} disabled={off} tip={p.played ? "Don't play this row: it stays on the page, playback goes past it" : 'Skipped: click to play this row again'}
          aria={p.played ? "Don't play this row" : 'Play this row'} onClick={act(() => p.onPlayed(!p.played))} />
        <Tile icon="▶|" label="Start" on={p.start} disabled={off} tip={p.start ? 'The song starts here: click to remove' : 'The song starts here: rows above are shown but not played'}
          aria={p.start ? 'Remove start' : 'Song starts here'} onClick={act(() => p.onStart(!p.start))} />
        <Tile icon="⏹" label="Stop" on={p.stop} disabled={off} tip={p.stop ? 'Playback stops after this row: click to remove' : 'Stop playback when this row ends'}
          aria={p.stop ? 'Remove stop' : 'Stop after this row'} onClick={act(() => p.onStop(!p.stop))} />
        <Tile icon="✎" label="Edit row" disabled={off} tip="Edit this row's words and chords" aria={`Edit row ${p.rowNo} (menu)`} onClick={act(p.onEdit)} />
        <Tile icon="♩" label="Rhythm" disabled={off} tip="Open the rhythm editor for this row: drag chords onto beats" aria={`Rhythm editor for row ${p.rowNo}`} onClick={act(p.onRhythm)} />
      </div>
      {off && <p className="muted small">{p.editBlock}</p>}
    </div>
  );
}
