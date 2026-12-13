import { simplifyChord, transposeChord } from '../../shared/chords';
import type { BarSheet } from '../../shared/bars';
import type { SongMeta } from '../../shared/model';
import { chooseShape } from '../../shared/shapes';
import { voicingFor, voicingOptions, type VoicingContext } from '../../shared/voicings';
import { ChordDiagram } from './ChordDiagram';

/**
 * Every chord in the song, with the shape chosen for it (the song's {define: …} or the default).
 * The editor passes onChange to show ◀ ▶ under each chord to pick another shape; the stage shows it read-only
 * as a cheat sheet at the end of the song.
 */
export function SongChords({ chords, meta, sheet, ctx, size = 110, onChange }: {
  chords: string[]; meta: Pick<SongMeta, 'transpose' | 'simplify'>; sheet: BarSheet; ctx: VoicingContext;
  size?: number; onChange?: (next: BarSheet) => void;
}) {
  return (
    <div className="diagram-row">
      {chords.map(c => {
        const d = meta.simplify ? simplifyChord(transposeChord(c, meta.transpose)) : transposeChord(c, meta.transpose);
        const opts = onChange ? voicingOptions(d, ctx) : [];
        const cur = voicingFor(d, ctx);
        const at = cur ? opts.findIndex(o => o.frets.join() === cur.frets.join()) : -1;
        // Pick a shape: saved in the song as {define: …}; the first option (the default) removes the define.
        const pick = (k: number) => {
          const o = opts[(k + opts.length) % opts.length]; if (!o || !onChange) return;
          onChange(chooseShape(sheet, ctx, d, o, 'song', { s: 0, r: 0, bar: 0, chord: 0 }).sheet);
        };
        return (
          <div key={c} className="diagram-pick">
            <ChordDiagram name={d} shape={cur} size={size} />
            {opts.length > 1 && <div className="shape-step">
              <button className="small" onClick={() => pick(at - 1)} aria-label={`Previous shape for ${d}`}>◀</button>
              <span className="small muted">{at >= 0 ? `${at + 1}/${opts.length}` : 'custom'}{sheet.defines[d] ? ' · saved' : ''}</span>
              <button className="small" onClick={() => pick(at + 1)} aria-label={`Next shape for ${d}`}>▶</button>
            </div>}
          </div>
        );
      })}
    </div>
  );
}
