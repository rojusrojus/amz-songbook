import { keysVoicing } from '../../shared/parts';

const LOW = 48; const HIGH = 76; // C3 … E5
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const isBlack = (m: number) => [1, 3, 6, 8, 10].includes(m % 12);
const nameOf = (m: number) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;

/** A chord on a keyboard (C3–E5): the left-hand bass key and the right-hand chord, with their names underneath. */
export function KeysDiagram({ chord, size = 160 }: { chord: string | null; size?: number }) {
  const v = chord ? keysVoicing(chord) : null;
  const whites: number[] = []; for (let m = LOW; m <= HIGH; m++) if (!isBlack(m)) whites.push(m);
  const ww = 10; const w = whites.length * ww; const h = 58; const bh = 36; const bw = 6.4;
  const xOf = (m: number) => whites.indexOf(isBlack(m) ? m - 1 : m) * ww;
  const cls = (m: number) => (v?.left === m ? 'left' : v?.right.includes(m) ? 'right' : '');
  return (
    <figure className="chord-diagram keys-diagram" style={{ width: size }}>
      <figcaption>{chord ?? '—'}</figcaption>
      <svg viewBox={`-1 -1 ${w + 2} ${h + 2}`} width={size} height={(size * (h + 2)) / (w + 2)} role="img"
        aria-label={v ? `Keys ${chord}: left ${v.left !== null ? nameOf(v.left) : '—'}, right ${v.right.map(nameOf).join(' ')}` : 'Keys: no chord'}>
        {whites.map(m => <rect key={m} x={xOf(m)} y={0} width={ww} height={h} rx={1.5} className={`wkey ${cls(m)}`} />)}
        {Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i).filter(isBlack).map(m => (
          <rect key={m} x={xOf(m) + ww - bw / 2} y={0} width={bw} height={bh} rx={1} className={`bkey ${cls(m)}`} />
        ))}
        <circle cx={xOf(60) + ww / 2} cy={h - 5} r={1.4} className="middle-c" />
      </svg>
      {v && <small className="keys-notes"><span className="l">{v.left !== null ? NAMES[v.left % 12] : ''}</span> · {v.right.map(m => NAMES[m % 12]).join(' ')}</small>}
    </figure>
  );
}
