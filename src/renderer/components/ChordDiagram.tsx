import type { ChordShape } from '../../shared/model';

const FRETS = 5;

/** SVG fretboard: 6 strings (low E on the left), dots, open/muted markers, barres and the starting fret. */
export function ChordDiagram({ name, shape, size = 160, capo = 0 }: { name: string; shape: ChordShape | null; size?: number; capo?: number }) {
  const w = 120; const h = 150; const left = 22; const top = 34; const gapX = (w - left * 2 + 12) / 5; const gapY = (h - top - 10) / FRETS;
  const base = shape?.baseFret ?? 1;
  const x = (s: number) => left + s * gapX;
  const y = (f: number) => top + (f - base + 0.5) * gapY;
  const pressed = shape?.frets.filter(f => f > 0) ?? [];
  let barre: { fret: number; from: number; to: number } | null = null;
  if (shape && pressed.length) {
    const minF = Math.min(...pressed);
    const on = shape.frets.map((f, i) => (f === minF ? i : -1)).filter(i => i >= 0);
    // A barre starts on the lowest sounding string, with no open strings ringing (F, Bm, barre shapes; not D).
    const lowest = shape.frets.findIndex(f => f >= 0);
    if (on.length >= 2 && on[0] === lowest && !shape.frets.includes(0)) {
      const from = on[0]; const to = on[on.length - 1];
      if (shape.frets.slice(from, to + 1).every(f => f >= minF) && to - from >= 2) barre = { fret: minF, from, to };
    }
  }
  return (
    <figure className="chord-diagram" style={{ width: size }}>
      <figcaption>{name}</figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} width={size} height={(size * h) / w} role="img" aria-label={shape ? `${name}: ${shape.frets.map(f => (f < 0 ? 'x' : f)).join(' ')}` : `${name}: no diagram`}>
        {shape ? <>
          {base === 1 ? <rect x={x(0) - 1} y={top - 4} width={x(5) - x(0) + 2} height={5} className="nut" />
            : <text x={x(0) - 8} y={y(base) + 4} className="base-fret" textAnchor="end">{base}</text>}
          {Array.from({ length: FRETS + 1 }, (_, i) => <line key={`f${i}`} x1={x(0)} x2={x(5)} y1={top + i * gapY} y2={top + i * gapY} className="fret" />)}
          {Array.from({ length: 6 }, (_, s) => <line key={`s${s}`} x1={x(s)} x2={x(s)} y1={top} y2={top + FRETS * gapY} className="string" />)}
          {shape.frets.map((f, s) => f < 0
            ? <text key={`m${s}`} x={x(s)} y={top - 10} textAnchor="middle" className="muted">×</text>
            : f === 0 ? <circle key={`o${s}`} cx={x(s)} cy={top - 14} r={4.5} className="open" /> : null)}
          {barre && <rect x={x(barre.from) - 6} y={y(barre.fret) - 6} width={x(barre.to) - x(barre.from) + 12} height={12} rx={6} className="dot" />}
          {shape.frets.map((f, s) => (f > 0 && f - base < FRETS && !(barre && f === barre.fret && s >= barre.from && s <= barre.to)
            ? <circle key={`d${s}`} cx={x(s)} cy={y(f)} r={6.5} className="dot" /> : null))}
        </> : <text x={w / 2} y={h / 2} textAnchor="middle" className="muted">no shape</text>}
      </svg>
      {capo > 0 && <small className="capo-note">capo {capo}</small>}
    </figure>
  );
}
