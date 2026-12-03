import { useEffect, useState } from 'react';
import type { VoicingContext } from '../../shared/voicings';
import { voicingFor } from '../../shared/voicings';
import { ChordDiagram } from './ChordDiagram';

/**
 * Hover a chord name in the lyrics (anything with data-chord) to see its diagram, for the song's tuning,
 * capo and custom shapes. Works with a mouse or trackpad; touch screens have no hover.
 */
export function ChordHover({ ctx, capo, size = 150 }: { ctx: VoicingContext; capo: number; size?: number }) {
  const [tip, setTip] = useState<{ name: string; x: number; y: number } | null>(null);
  useEffect(() => {
    let timer = 0;
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-chord]');
      window.clearTimeout(timer);
      if (!el) { setTip(null); return; }
      const r = el.getBoundingClientRect();
      timer = window.setTimeout(() => setTip({ name: el.dataset.chord!, x: r.left + r.width / 2, y: r.top }), 120);
    };
    const hide = () => { window.clearTimeout(timer); setTip(null); };
    document.addEventListener('mouseover', over);
    window.addEventListener('scroll', hide, true);
    document.addEventListener('pointerdown', hide);
    return () => { window.clearTimeout(timer); document.removeEventListener('mouseover', over); window.removeEventListener('scroll', hide, true); document.removeEventListener('pointerdown', hide); };
  }, []);
  if (!tip) return null;
  const h = size * 1.45;
  const above = tip.y > h + 24;
  const left = Math.max(8, Math.min(window.innerWidth - size - 24, tip.x - size / 2 - 8));
  const top = above ? tip.y - h - 16 : tip.y + 36;
  return (
    <div className="chord-hover" style={{ left, top }} role="tooltip">
      <ChordDiagram name={tip.name} shape={voicingFor(tip.name, ctx)} size={size} capo={capo} />
    </div>
  );
}
