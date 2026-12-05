import { useEffect, useRef, useState } from 'react';
import type { ChordShape } from '../../shared/model';
import type { VoicingContext } from '../../shared/voicings';
import { voicingFor } from '../../shared/voicings';
import { ChordDiagram } from './ChordDiagram';
import { setChordTipApi } from './chordTip';

/**
 * The diagram popup for chord names in the lyrics: on hover with a mouse or trackpad (when `hover`), and on a tap
 * or click (the iPad has no hover). Tapping the same chord again, or anywhere else, closes it.
 */
export function ChordHover({ ctx, capo, size = 150, hover = true }: { ctx: VoicingContext; capo: number; size?: number; hover?: boolean }) {
  const [tip, setTip] = useState<{ name: string; x: number; y: number; tapped: boolean; shape?: ChordShape | null } | null>(null);
  const tipRef = useRef(tip); tipRef.current = tip;
  const timer = useRef(0);
  useEffect(() => {
    setChordTipApi({
      hover,
      show: (name, el, tapped, shape) => {
        window.clearTimeout(timer.current);
        const t = tipRef.current;
        if (tapped && t?.tapped && t.name === name) { setTip(null); return; } // tap again: close
        if (!tapped && t?.tapped) return; // a tapped diagram stays until closed
        const r = el.getBoundingClientRect();
        const open = () => setTip({ name, x: r.left + r.width / 2, y: r.top, tapped, shape });
        if (tapped) open(); else timer.current = window.setTimeout(open, 120);
      },
      hide: onlyHover => { window.clearTimeout(timer.current); if (!onlyHover || !tipRef.current?.tapped) setTip(null); },
    });
    return () => setChordTipApi(null);
  }, [hover]);
  useEffect(() => {
    if (!tip?.tapped) return;
    const away = () => setTip(null);
    const t = window.setTimeout(() => document.addEventListener('pointerdown', away), 0);
    return () => { window.clearTimeout(t); document.removeEventListener('pointerdown', away); };
  }, [tip?.tapped, tip?.name]);
  if (!tip) return null;
  const h = size * 1.45;
  const above = tip.y > h + 24;
  const left = Math.max(8, Math.min(window.innerWidth - size - 24, tip.x - size / 2 - 8));
  const top = above ? tip.y - h - 16 : tip.y + 36;
  return (
    <div className="chord-hover" style={{ left, top }} role="tooltip">
      <ChordDiagram name={tip.name} shape={tip.shape ?? voicingFor(tip.name, ctx)} size={size} capo={capo} />
    </div>
  );
}
