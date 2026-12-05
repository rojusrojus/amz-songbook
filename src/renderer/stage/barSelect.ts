// Select bars on the stage to loop them: press on a bar and drag to another (mouse), or touch and hold a bar and then
// drag (iPad). A plain click or tap does what it always did. Bars carry data-bar, their rows data-row.
import { useEffect, useRef } from 'react';
import type { BarRef } from '../../shared/playback';

const HOLD_MS = 400;
const MOVE_PX = 8;

/** The bar under a point, or null. */
export function barAt(x: number, y: number): BarRef | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const bar = el?.closest<HTMLElement>('[data-bar]'); const row = el?.closest<HTMLElement>('[data-row]');
  return bar && row ? { row: Number(row.dataset.row), bar: Number(bar.dataset.bar) } : null;
}

const same = (a: BarRef | null, b: BarRef | null) => !!a && !!b && a.row === b.row && a.bar === b.bar;

/**
 * Bar selection on `root`. `onMove` gets the selection while dragging (null when it ends without one), `onDone` the
 * finished one. `selecting` tells touch scrolling to stand still.
 */
export function useBarSelect(root: React.RefObject<HTMLElement | null>, enabled: boolean,
  onMove: (sel: { a: BarRef; b: BarRef } | null) => void, onDone: (a: BarRef, b: BarRef) => void) {
  const cb = useRef({ onMove, onDone }); cb.current = { onMove, onDone };
  const selecting = useRef(false);
  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    let start: (BarRef & { x: number; y: number; id: number; touch: boolean }) | null = null;
    let last: BarRef | null = null;
    let timer = 0;
    const begin = () => { if (!start) return; selecting.current = true; last = { row: start.row, bar: start.bar }; cb.current.onMove({ a: start, b: last }); };
    const reset = () => { window.clearTimeout(timer); start = null; last = null; selecting.current = false; };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return;
      const t = e.target as HTMLElement;
      if (t.closest('button, input, select, textarea, .word-menu, .row-menu')) return;
      const at = barAt(e.clientX, e.clientY); if (!at) return;
      start = { ...at, x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== 'mouse' };
      timer = window.setTimeout(begin, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      if (!selecting.current) {
        const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_PX;
        if (start.touch) { if (moved) reset(); return; } // a touch that moves first is a scroll
        const at = barAt(e.clientX, e.clientY);
        if (moved && at && !same(at, start)) begin(); else return;
      }
      e.preventDefault();
      const at = barAt(e.clientX, e.clientY);
      if (at && !same(at, last)) { last = at; cb.current.onMove({ a: start, b: at }); }
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const was = selecting.current; const a: BarRef = { row: start.row, bar: start.bar }; const b = last;
      reset();
      if (!was || !b) return;
      // The click that follows a drag is not a click on a word.
      const swallow = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50);
      cb.current.onDone(a, b);
    };
    const cancel = () => { if (selecting.current) cb.current.onMove(null); reset(); };
    // No text selection or iPad callout while holding on the words.
    const noSelect = (e: Event) => { if (start) e.preventDefault(); };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    el.addEventListener('selectstart', noSelect);
    el.addEventListener('contextmenu', noSelect);
    return () => {
      reset();
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      el.removeEventListener('selectstart', noSelect);
      el.removeEventListener('contextmenu', noSelect);
    };
  }, [root, enabled]);
  return selecting;
}
