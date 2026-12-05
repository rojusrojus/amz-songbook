import { barChordsUsed, type BarSheet } from '../../shared/bars';
import { guitar2Ctx, guitar2Name, newGuitarPart, sectionNames, unmatched, type GuitarPart } from '../../shared/parts';
import { shapeKey } from '../../shared/shapes';
import { voicingFor, voicingOptions } from '../../shared/voicings';
import { ChordDiagram } from './ChordDiagram';

interface Props {
  part: GuitarPart | undefined;
  sheet: BarSheet;
  main: { capo: number; tuning: string; transpose: number; simplify: boolean };
  tunings: [string, string][];
  prefs?: Record<string, string>;
  onChange: (part: GuitarPart | undefined) => void;
}

/**
 * A second guitar: the same bars as the main sheet, with its own capo, tuning and shapes, and a riff or note per part
 * of the song. Saved next to the song (songs/<slug>.parts.json); the main sheet and its Ultimate Guitar text stay as
 * they are.
 */
export function PartEditor({ part, sheet, main, tunings, prefs, onChange }: Props) {
  if (!part) return (
    <div className="part-editor empty">
      <p className="muted">A second guitar plays along with the same bars, with its own capo, shapes and riffs. Bandmates pick “Guitar 2” on their own device and follow your playback.</p>
      <button className="primary" onClick={() => onChange(newGuitarPart(main.tuning))}>+ Add a second guitar</button>
    </div>
  );
  const set = (p: Partial<GuitarPart>) => onChange({ ...part, ...p });
  const names = sectionNames(sheet);
  const lost = unmatched(part, sheet);
  const setSection = (name: string, v: { tab?: string[]; note?: string }) => {
    const cur = { ...part.sections[name], ...v };
    const sections = { ...part.sections };
    if (!cur.tab?.some(l => l.trim()) && !cur.note?.trim()) delete sections[name]; else sections[name] = cur;
    set({ sections });
  };
  const ctx = guitar2Ctx(part, prefs);
  const chords = [...new Set(barChordsUsed(sheet).map(c => guitar2Name(c, main.transpose, main.simplify, main.capo, part)))];
  const pick = (name: string, k: number) => {
    const opts = voicingOptions(name, { ...ctx, defines: {} });
    const o = opts[(k + opts.length) % opts.length]; if (!o) return;
    const usual = voicingFor(name, { ...ctx, defines: {} });
    const shapes = { ...part.shapes };
    if (usual && shapeKey(usual) === shapeKey(o)) delete shapes[name]; else shapes[name] = shapeKey(o);
    set({ shapes });
  };
  const sounding = main.capo - part.capo;

  return (
    <div className="part-editor" aria-label="Guitar 2">
      <div className="row part-head">
        <label className="field small-field">Capo
          <span className="stepper">
            <button className="small" onClick={() => set({ capo: Math.max(0, part.capo - 1) })} aria-label="Guitar 2 capo down">−</button>
            <output aria-label="Guitar 2 capo">{part.capo}</output>
            <button className="small" onClick={() => set({ capo: Math.min(12, part.capo + 1) })} aria-label="Guitar 2 capo up">+</button>
          </span>
        </label>
        <label className="field small-field">Tuning
          <select value={tunings.some(t => t[0] === part.tuning) ? part.tuning : 'custom'} onChange={e => e.target.value !== 'custom' && set({ tuning: e.target.value })} aria-label="Guitar 2 tuning">
            {tunings.map(([v, l]) => <option key={v} value={v}>{l}</option>)}<option value="custom">Custom…</option>
          </select>
        </label>
        <span className="muted small">{sounding === 0 ? 'Same shapes as the main guitar.' : `Shapes ${Math.abs(sounding)} semitone${Math.abs(sounding) > 1 ? 's' : ''} ${sounding > 0 ? 'up' : 'down'} from the main guitar, same sound.`}</span>
        <button className="small danger" onClick={() => confirm('Remove the second guitar part?') && onChange(undefined)}>Remove guitar 2</button>
      </div>

      {chords.length > 0 && <div className="diagram-row" aria-label="Guitar 2 chords">
        {chords.map(c => {
          const opts = voicingOptions(c, { ...ctx, defines: {} });
          const cur = voicingFor(c, ctx);
          const at = cur ? opts.findIndex(o => shapeKey(o) === shapeKey(cur)) : -1;
          return (
            <div key={c} className="diagram-pick">
              <ChordDiagram name={c} shape={cur} size={96} capo={part.capo} />
              {opts.length > 1 && <div className="shape-step">
                <button className="small" onClick={() => pick(c, at - 1)} aria-label={`Previous guitar 2 shape for ${c}`}>◀</button>
                <span className="small muted">{at >= 0 ? `${at + 1}/${opts.length}` : 'custom'}</span>
                <button className="small" onClick={() => pick(c, at + 1)} aria-label={`Next guitar 2 shape for ${c}`}>▶</button>
              </div>}
            </div>
          );
        })}
      </div>}

      <h4>Riffs and notes per part</h4>
      {!names.length && <p className="muted small">The sheet has no named parts yet (Verse, Chorus…). Name them in the main sheet to add riffs.</p>}
      {names.map(n => {
        const sp = part.sections[n] ?? {};
        return (
          <div key={n} className="part-section">
            <strong>{n}</strong>
            <input value={sp.note ?? ''} placeholder="Note, e.g. arpeggio, let ring" onChange={e => setSection(n, { note: e.target.value })} aria-label={`Guitar 2 note for ${n}`} />
            <textarea className="mono" rows={Math.max(2, (sp.tab?.length ?? 0) + 1)} value={(sp.tab ?? []).join('\n')} placeholder="Riff or tab: paste or type the tab lines" spellCheck={false}
              onChange={e => setSection(n, { tab: e.target.value ? e.target.value.split('\n') : [] })} aria-label={`Guitar 2 riff for ${n}`} />
          </div>
        );
      })}
      {lost.length > 0 && <div className="part-lost" role="status">
        <p className="small">Kept from parts that are no longer in the sheet (renamed or removed):</p>
        {lost.map(n => (
          <div key={n} className="row small">
            <strong>{n}</strong>
            <select defaultValue="" onChange={e => { const to = e.target.value; if (!to) return; const sections = { ...part.sections, [to]: part.sections[n] }; delete sections[n]; set({ sections }); }} aria-label={`Give ${n} to`}>
              <option value="">Give to…</option>{names.filter(x => !part.sections[x]).map(x => <option key={x} value={x}>{x}</option>)}
            </select>
            <button className="small danger" onClick={() => { const sections = { ...part.sections }; delete sections[n]; set({ sections }); }}>Delete</button>
          </div>
        ))}
      </div>}
    </div>
  );
}
