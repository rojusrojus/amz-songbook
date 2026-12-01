import { memo } from 'react';
import type { Line } from '../../shared/model';
import { displayChord } from '../../shared/chords';

interface Props {
  line: Line;
  transpose: number;
  simplify: boolean;
  showChords: boolean;
  /** Karaoke fill per segment (0..1); undefined = no fill drawn. */
  fills?: number[];
  state?: 'past' | 'current' | 'next' | 'future';
}

/** Splits a segment's text into word chunks so long lines wrap between words. */
const chunks = (text: string) => text.match(/\S+\s*|\s+/g) ?? [''];

/** One sheet line: chords over the right syllables (not monospace), with an optional karaoke fill. */
export const SheetLine = memo(function SheetLine({ line, transpose, simplify, showChords, fills, state }: Props) {
  if (line.kind === 'comment') return <div className="sheet-comment">{line.text}</div>;
  if (line.kind === 'tab') return <pre className={`sheet-tab ${state ?? ''}`}>{line.rows.join('\n')}</pre>;
  const hasChords = showChords && line.segments.some(s => s.chord);
  // Intro/instrumental lines: only chords (plus maybe "x2"). Show them as one big row; the playing chord lights up.
  if (hasChords && line.segments.every(g => /^\s*(\(?x\s*\d+\)?|\d+\s*x)?\s*$/i.test(g.text))) {
    const repeat = line.segments.map(g => g.text.trim()).filter(Boolean).join(' ');
    const now = fills ? fills.reduce((acc, f, i) => (f > 0 ? i : acc), -1) : -1;
    return (
      <div className={`sheet-line chord-row ${state ?? ''}`}>
        {line.segments.map((g, i) => g.chord !== undefined && (
          <span key={i} className={`row-chord ${i === now ? 'now' : fills && i < now ? 'done' : ''}`}>{displayChord(g.chord, transpose, simplify)}</span>
        ))}
        {repeat && <span className="repeat">{repeat}</span>}
      </div>
    );
  }
  return (
    <div className={`sheet-line ${state ?? ''} ${hasChords ? 'with-chords' : ''}`}>
      {line.segments.map((seg, si) => {
        const parts = chunks(seg.text);
        const total = seg.text.length || 1;
        const fill = fills?.[si];
        let offset = 0;
        return parts.map((part, pi) => {
          const from = offset; offset += part.length;
          const chunkFill = fill === undefined ? undefined : Math.max(0, Math.min(1, (fill * total - from) / (part.length || 1)));
          const chord = pi === 0 && seg.chord !== undefined && showChords ? displayChord(seg.chord, transpose, simplify) : null;
          const visible = part.length ? part : ' ';
          return (
            <span className="chunk" key={`${si}.${pi}`}>
              {hasChords && <span className="chord">{chord ?? ' '}</span>}
              <span className="lyr">
                <span className="lyr-base">{visible}</span>
                {chunkFill !== undefined && chunkFill > 0 && <span className="lyr-fill" style={{ width: `${chunkFill * 100}%` }}>{visible}</span>}
              </span>
            </span>
          );
        });
      })}
    </div>
  );
});
