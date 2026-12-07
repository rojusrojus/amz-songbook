import type { ChordAt } from '../../shared/bars';
import type { ChordShape } from '../../shared/model';
// A tiny channel between chord names (in BarRow) and the diagram popup (ChordHover), without page-wide listeners.
export interface ChordTipApi { show: (name: string, el: HTMLElement, tapped: boolean, shape?: ChordShape | null, at?: ChordAt) => void; hide: (onlyHover?: boolean) => void; hover: boolean }
let api: ChordTipApi | null = null;
export const setChordTipApi = (a: ChordTipApi | null) => { api = a; };

/** Props for a chord name: hover shows its diagram (mouse), a tap/click toggles it (iPad); the click goes no further. */
/** `shape`: the shape chosen for this very chord (its own, or its part's); otherwise the song's. `at`: the chord itself
 *  in the song (so the popup's ‹ › change this one spot only). */
export function chordTipProps(name: string, shape?: ChordShape | null, at?: ChordAt) {
  return {
    'data-chord': name,
    onClick: (e: React.MouseEvent<HTMLElement>) => { if (!api) return; e.stopPropagation(); e.preventDefault(); api.show(name, e.currentTarget, true, shape, at); },
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => { if (api?.hover) api.show(name, e.currentTarget, false, shape, at); },
    onMouseLeave: () => api?.hide(true),
  };
}
