import type { ChordShape } from '../../shared/model';
// A tiny channel between chord names (in BarRow) and the diagram popup (ChordHover), without page-wide listeners.
export interface ChordTipApi { show: (name: string, el: HTMLElement, tapped: boolean, shape?: ChordShape | null) => void; hide: (onlyHover?: boolean) => void; hover: boolean }
let api: ChordTipApi | null = null;
export const setChordTipApi = (a: ChordTipApi | null) => { api = a; };

/** Props for a chord name: hover shows its diagram (mouse), a tap/click toggles it (iPad); the click goes no further. */
/** `shape`: the shape chosen for this very chord (its own, or its part's); otherwise the song's. */
export function chordTipProps(name: string, shape?: ChordShape | null) {
  return {
    'data-chord': name,
    onClick: (e: React.MouseEvent<HTMLElement>) => { if (!api) return; e.stopPropagation(); e.preventDefault(); api.show(name, e.currentTarget, true, shape); },
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => { if (api?.hover) api.show(name, e.currentTarget, false, shape); },
    onMouseLeave: () => api?.hide(true),
  };
}
