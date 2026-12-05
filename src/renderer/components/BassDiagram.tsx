import { bassMidi, bassSpots } from '../../shared/parts';

const FRETS = 7;

/**
 * Where to play a bass note: the neck drawn like a chord diagram (low string on the left, nut at the top, frets 1–7).
 * The lowest-sounding spot is the big dot; the same note elsewhere is a small one. Open strings show as a ring.
 */
export function BassDiagram({ note, chord, tuning, size = 150 }: { note: string | null; chord?: string; tuning: string; size?: number }) {
  const n = bassMidi(tuning)?.length ?? 4;
  const w = 120; const h = 170; const left = 24; const top = 30;
  const gapX = (w - left * 2) / (n - 1); const gapY = (h - top - 10) / FRETS;
  const x = (s: number) => left + s * gapX;
  const y = (f: number) => top + (f - 0.5) * gapY;
  const spots = note ? bassSpots(note, tuning, FRETS) : [];
  const main = spots.find(s => s.main);
  return (
    <figure className="chord-diagram bass-diagram" style={{ width: size }}>
      <figcaption>{note ?? '—'}{chord && chord !== note && <small className="bass-of"> {chord}</small>}</figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} width={size} height={(size * h) / w} role="img"
        aria-label={note && main ? `Bass ${note}: string ${n - main.string}, ${main.fret ? `fret ${main.fret}` : 'open'}` : 'Bass: no note'}>
        <rect x={x(0) - 1} y={top - 4} width={x(n - 1) - x(0) + 2} height={5} className="nut" />
        {Array.from({ length: FRETS + 1 }, (_, i) => <line key={`f${i}`} x1={x(0)} x2={x(n - 1)} y1={top + i * gapY} y2={top + i * gapY} className="fret" />)}
        {Array.from({ length: n }, (_, s) => <line key={`s${s}`} x1={x(s)} x2={x(s)} y1={top} y2={top + FRETS * gapY} className="string" style={{ strokeWidth: 1.2 + (n - 1 - s) * 0.5 }} />)}
        {[3, 5, 7].map(f => <circle key={`m${f}`} cx={w - 8} cy={y(f)} r={2} className="fret-mark" />)}
        {spots.map(s => (s.fret === 0
          ? <circle key={`${s.string}-0`} cx={x(s.string)} cy={top - 14} r={s.main ? 6 : 4} className={s.main ? 'open main' : 'open'} />
          : <circle key={`${s.string}-${s.fret}`} cx={x(s.string)} cy={y(s.fret)} r={s.main ? 8 : 4.5} className={s.main ? 'dot main' : 'dot other'} />))}
      </svg>
    </figure>
  );
}
