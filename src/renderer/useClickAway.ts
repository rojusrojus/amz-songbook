import { useEffect, useRef, type RefObject } from 'react';

/**
 * Close a panel when you press outside it (and on Esc). Buttons that open or close the panel carry `data-panel-toggle`
 * so pressing them doesn't close and reopen it; popups that belong to the panel (bar menu, chord diagram, dialogs) are
 * ignored too.
 */
export function useClickAway(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || !t.isConnected || ref.current?.contains(t)) return;
      if (t.closest('[data-panel-toggle], .word-menu, .chord-hover, .modal, dialog, [role="dialog"]')) return;
      close.current();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    const timer = window.setTimeout(() => window.addEventListener('pointerdown', away, true), 0);
    window.addEventListener('keydown', esc);
    return () => { window.clearTimeout(timer); window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', esc); };
  }, [ref]);
}
