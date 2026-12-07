import { Fragment, memo } from 'react';
import { barBeats, isInstrumental, type Bar, type ChordAt, type Row } from '../../shared/bars';
import { displayChord } from '../../shared/chords';
import type { ChordShape } from '../../shared/model';
import { chordTipProps } from './chordTip';
import { barreFret, roman } from '../../shared/shapes';

/** A chord's name, with a small barre mark (the fret in roman numerals, under a bar) when its shape is a barre. */
function ChordName({ name, shape, at, barres, className = 'chord-name', style }: { name: string; shape: ChordShape | null | undefined; at?: ChordAt; barres?: boolean; className?: string; style?: React.CSSProperties }) {
  const fret = barres ? barreFret(shape) : null;
  return <span className={className} style={style} {...chordTipProps(name, shape, at)}>{name}{fret !== null && <sup className="barre-mark" aria-label={`barre at fret ${fret}`} data-tip={`Barre at fret ${fret}`}>{roman(fret)}</sup>}</span>;
}

interface Props {
  row: Row;
  bpb: number;
  transpose: number;
  simplify: boolean;
  showChords: boolean;
  state?: 'past' | 'current' | 'next' | 'future';
  /** Karaoke fill per bar (0..1 of its words); undefined = no fill drawn. */
  fills?: number[];
  pickupFill?: number;
  /** The bar being played (current row only), its beat, and the repeat pass. */
  now?: { bar: number; beat: number; pass: number; passes: number };
  /** The shape chosen for a chord of this row (its own or its part's), for the diagram on hover. */
  shapeOf?: (c: ChordAt) => ChordShape | null | undefined;
  /** Bars selected (to loop), first to last, in this row; and the ✕ that stops the loop, on one bar. */
  sel?: [number, number];
  loopX?: { bar: number; onClick: () => void };
  /** Another instrument's chord names (e.g. a second guitar with its own capo), instead of transpose/simplify. */
  nameOf?: (written: string) => string;
  /** Tap a bar (rehearsal / editor). */
  onBar?: (bar: number) => void;
  /** Shown, but playback goes past it (a tab, a comment line, an alternative ending). */
  skipped?: boolean;
  /** The bar open in the bar menu: outlined. */
  editBar?: number;
  /** Click the ⏹ stop badge (removes the marker). */
  onStopClick?: () => void;
  /** Click the ▶ start badge (removes the marker). */
  onStartClick?: () => void;
  /** Click a word: edit the rhythm right there (bar, character in the bar's words, where on screen). */
  onWord?: (w: WordClick) => void;
  /** Mark chords played as a barre (from their shapes). */
  barres?: boolean;
}
export interface WordClick { bar: number; at: number; x: number; y: number }

/** Word chunks of a text, cut also at the given character positions (where chords sit). */
function pieces(text: string, cuts: number[]): { from: number; text: string }[] {
  const at = new Set([0, ...cuts.filter(c => c > 0 && c < text.length)]);
  for (const m of text.matchAll(/\S+\s*/g)) at.add(m.index!);
  const starts = [...at].sort((a, b) => a - b);
  return starts.map((s, i) => ({ from: s, text: text.slice(s, starts[i + 1] ?? text.length) })).filter(p => p.text.length);
}

function Words({ text, chords, fill, show, hasChords, onPick, shapeOf, barres }: { barres?: boolean; text: string; chords: ChordAt[]; fill?: number; show: (c: string) => string; hasChords: boolean; onPick?: (at: number, e: React.MouseEvent) => void; shapeOf?: (c: ChordAt) => ChordShape | null | undefined }) {
  const ps = pieces(text, chords.map(c => c.at));
  const filled = fill === undefined ? undefined : fill * text.length;
  if (!ps.length) ps.push({ from: 0, text: '' });
  // Each chord sits on the piece its position falls in.
  const pieceOf = (at: number) => { let k = 0; ps.forEach((p, i) => { if (p.from <= at) k = i; }); return k; };
  return <>{ps.map((p, pi) => {
    const here = chords.filter(c => pieceOf(c.at) === pi);
    const f = filled === undefined ? undefined : Math.max(0, Math.min(1, (filled - p.from) / (p.text.length || 1)));
    const visible = p.text || ' ';
    return (
      <span className={`chunk ${onPick ? 'pickable' : ''}`} key={p.from} onClick={onPick ? e => { e.stopPropagation(); onPick(p.from, e); } : undefined}>
        {hasChords && <span className="chord">{here.length ? here.map((c, k) => <Fragment key={k}>{k > 0 && ' '}<ChordName name={show(c.name)} shape={shapeOf?.(c)} at={c} barres={barres} /></Fragment>) : ' '}</span>}
        <span className="lyr">
          <span className="lyr-base">{visible}</span>
          {f !== undefined && f > 0 && <span className="lyr-fill" style={{ width: `${f * 100}%` }}>{visible}</span>}
        </span>
      </span>
    );
  })}</>;
}

/** One dot per beat, the current one lit. Small: floats over a bar with words. Big: sits on the text line of a bar
 *  without words (a rest, a held chord, an instrumental bar) and takes its place, so the silence is visible. */
function Dots({ beats, beat, big }: { beats: number; beat?: number; big?: boolean }) {
  const on = beat === undefined ? -1 : Math.floor(beat);
  return <span className={`beat-dots ${big ? 'big' : ''}`} aria-hidden="true">{Array.from({ length: beats }, (_, i) => <i key={i} className={on === i ? 'on' : ''} />)}</span>;
}

/** One row of bars: flowing words with faint bar lines; the bar being played gets a soft box and beat dots. */
export const BarRow = memo(function BarRow({ row, bpb, transpose, simplify, showChords, state, fills, pickupFill, now, onBar, onWord, skipped, editBar, onStopClick, onStartClick, shapeOf, nameOf, sel, loopX, barres }: Props) {
  const startMark = !row.start ? null : onStartClick
    ? <button className="start-mark" onClick={e => { e.stopPropagation(); onStartClick(); }} aria-label="Remove the start marker" data-tip="The song starts here · click to remove">▶ start ✕</button>
    : <span className="start-mark" title="The song starts here">▶ start</span>;
  const stopMark = !row.stop ? null : onStopClick
    ? <button className="stop-mark" onClick={e => { e.stopPropagation(); onStopClick(); }} aria-label="Remove the stop marker" data-tip="Playback stops after this row · click to remove">⏹ stop ✕</button>
    : <span className="stop-mark" title="Playback stops after this row">⏹ stop</span>;
  const skip = skipped ? <span className="not-played" title="Shown, but playback goes past it">not played</span> : null;
  const inSel = (i: number) => !!sel && i >= sel[0] && i <= sel[1];
  const x = (i: number) => (loopX?.bar === i ? <button className="loop-x" onClick={e => { e.stopPropagation(); loopX.onClick(); }} aria-label="Stop looping" data-tip="Stop looping and playing (Esc)">✕</button> : null);
  const show = (c: string) => (nameOf ? nameOf(c) : displayChord(c, transpose, simplify));
  const repeat = row.repeat && row.repeat > 1 ? <span className="row-repeat">×{row.repeat}{now && now.passes > 1 ? <small> {now.pass + 1}/{now.passes}</small> : null}</span> : null;

  if (isInstrumental(row)) {
    return (
      <div className={`bar-row instrumental ${state ?? ''} ${skipped ? 'skipped' : ''}`}>
        {skip}
        {startMark}
        {row.tab && <pre className="sheet-tab">{row.tab.join('\n')}</pre>}
        <div className="squares">
          {row.bars.map((b, i) => {
            const beats = barBeats(b, bpb);
            return (
              <span key={i} data-bar={i} className={`square ${inSel(i) ? 'sel' : ''} ${editBar === i ? 'editing' : ''} ${now?.bar === i ? 'now' : ''} ${b.beats ? 'odd' : ''} ${onWord ? 'pickable' : ''}`} style={{ flexGrow: beats, maxWidth: `${beats * 1.5}em` }}
                onClick={onWord ? e => { e.stopPropagation(); onWord({ bar: i, at: 0, x: e.clientX, y: e.clientY }); } : onBar ? () => onBar(i) : undefined}>
                {showChords && b.chords.map((c, k) => <ChordName key={k} className="sq-chord" name={show(c.name)} shape={shapeOf?.(c)} at={c} barres={barres} style={{ left: `${(c.beat / beats) * 100}%` }} />)}
                <Dots big beats={beats} beat={now?.bar === i ? now.beat : undefined} />
                {x(i)}
              </span>
            );
          })}
          {repeat}
          {stopMark}
        </div>
      </div>
    );
  }

  const hasChords = showChords && (row.bars.some(b => b.chords.length) || !!row.pickup?.chords.length);
  return (
    <div className={`bar-row sheet-line ${state ?? ''} ${hasChords ? 'with-chords' : ''} ${skipped ? 'skipped' : ''}`}>
      {skip}
      {startMark}
      {row.pickup && <span className="pickup"><Words text={row.pickup.text} chords={row.pickup.chords} fill={pickupFill} show={show} hasChords={hasChords} shapeOf={shapeOf} barres={barres} /></span>}
      {row.bars.map((b: Bar, i) => {
        const rest = !b.lyric;
        return (
          <span key={i} data-bar={i} className={`bar ${inSel(i) ? 'sel' : ''} ${rest ? 'rest' : ''} ${editBar === i ? 'editing' : ''} ${now?.bar === i ? 'now' : ''}`} onClick={onBar ? () => onBar(i) : undefined}>
            {i > 0 && <span className="barline" aria-hidden="true" />}
            {rest
              ? <span className={`chunk ${onWord ? 'pickable' : ''}`} onClick={onWord ? e => { e.stopPropagation(); onWord({ bar: i, at: 0, x: e.clientX, y: e.clientY }); } : undefined}>{hasChords && <span className="chord">{b.chords.length ? b.chords.map((c, k) => <Fragment key={k}>{k > 0 && ' '}<ChordName name={show(c.name)} shape={shapeOf?.(c)} at={c} barres={barres} /></Fragment>) : ' '}</span>}<span className="lyr rest-lyr"><Dots big beats={barBeats(b, bpb)} beat={now?.bar === i ? now.beat : undefined} /></span></span>
              : <Words text={b.lyric} chords={b.chords} fill={fills?.[i]} show={show} hasChords={hasChords} shapeOf={shapeOf} barres={barres} onPick={onWord ? (at, e) => onWord({ bar: i, at, x: e.clientX, y: e.clientY }) : undefined} />}
            {!rest && now?.bar === i && <Dots beats={barBeats(b, bpb)} beat={now.beat} />}
            {x(i)}
          </span>
        );
      })}
      {repeat}
      {stopMark}
    </div>
  );
});
