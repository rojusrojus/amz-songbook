import { useEffect, useRef } from 'react';
import { barBeats, type BarSheet } from '../../shared/bars';
import { displayChord, isChord, isNoChord } from '../../shared/chords';
import { mergeWithPrevious, removeChord, setChordAt, setChordBeat, splitBarAt, type Addr } from '../../shared/rhythmOps';
import type { WordClick } from './BarRow';

interface Props {
  sheet: BarSheet; at: Addr; click: WordClick; bpb: number;
  songChords: string[]; transpose: number; simplify: boolean;
  onChange: (next: BarSheet) => void;
  onRhythm: () => void;
  onClose: () => void;
}

/** Edit the rhythm right where you clicked in the words: a chord on this word and its beat, a bar line here. */
export function WordMenu({ sheet, at, click, bpb, songChords, transpose, simplify, onChange, onRhythm, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const t = window.setTimeout(() => window.addEventListener('pointerdown', away), 0);
    window.addEventListener('keydown', esc);
    return () => { window.clearTimeout(t); window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [onClose]);

  const row = sheet.sections[at.s]?.rows[at.r];
  const bar = row?.bars[click.bar];
  if (!row || !bar) return null;
  const beats = barBeats(bar, bpb);
  const word = bar.lyric.slice(click.at).match(/^\S+/)?.[0] ?? '';
  const ci = bar.chords.findIndex(c => c.at === click.at);
  const chord = ci >= 0 ? bar.chords[ci] : null;
  const show = (c: string) => displayChord(c, transpose, simplify);
  const put = (name: string) => onChange(setChordAt(sheet, at, click.bar, click.at, name, bpb));
  const other = () => {
    const n = window.prompt('Chord on this word (e.g. Am, G/B, N.C.)')?.trim();
    if (!n) return;
    if (!isChord(n) && !isNoChord(n)) { window.alert(`“${n}” is not a chord name.`); return; }
    put(isNoChord(n) ? 'N.C.' : n);
  };
  const left = Math.min(click.x, window.innerWidth - 340);
  const top = Math.min(click.y + 14, window.innerHeight - 260);

  return (
    <div className="word-menu" ref={ref} style={{ left: Math.max(8, left), top: Math.max(8, top) }} role="dialog" aria-label="Rhythm at this word">
      <p className="wm-title">{word ? <>“{word}”</> : <em>rest / held</em>} <span className="muted small">· bar {click.bar + 1}</span></p>
      {chord ? (
        <div className="wm-group">
          <span className="wm-label"><strong>{show(chord.name)}</strong> on beat</span>
          <span className="wm-beats">{Array.from({ length: beats }, (_, b) => (
            <button key={b} className={`small ${Math.floor(chord.beat) === b ? 'on' : ''}`} onClick={() => onChange(setChordBeat(sheet, at, click.bar, ci, b, bpb))} aria-label={`${chord.name} on beat ${b + 1}`}>{b + 1}</button>
          ))}</span>
          <button className="small danger" onClick={() => onChange(removeChord(sheet, at, click.bar, ci))}>Remove chord</button>
        </div>
      ) : (
        <div className="wm-group">
          <span className="wm-label">Chord on this word:</span>
          <span className="wm-chips">
            {songChords.map(c => <button key={c} className="small chip" onClick={() => put(c)}>{show(c)}</button>)}
            <button className="small" onClick={other}>Other…</button>
          </span>
        </div>
      )}
      <div className="wm-group">
        {click.at > 0 && <button className="small" onClick={() => { onChange(splitBarAt(sheet, at, click.bar, click.at, bpb)); onClose(); }}>| New bar starts here</button>}
        {click.at === 0 && click.bar > 0 && <button className="small" onClick={() => { onChange(mergeWithPrevious(sheet, at, click.bar, bpb)); onClose(); }}>Join with the bar before</button>}
        <button className="small" onClick={() => { onRhythm(); onClose(); }}>Rhythm editor…</button>
      </div>
    </div>
  );
}
