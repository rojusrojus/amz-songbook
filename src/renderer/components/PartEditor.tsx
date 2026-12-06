import { barChordsUsed, type BarSheet } from '../../shared/bars';
import { DrumGrid } from './DrumGrid';
import { FILLS, PRESETS, setSub, type Groove, type Sub } from '../../shared/drums';
import { newDrumsPart, type DrumsPart, BASS_TUNINGS, bassNote, guitar2Ctx, guitar2Name, newBassPart, newGuitarPart, newKeysPart, soundingChord, type KeysPart, sectionNames, unmatched, type BassPart, type GuitarPart, type SectionPart } from '../../shared/parts';
import { displayChord } from '../../shared/chords';
import { BassDiagram } from './BassDiagram';
import { KeysDiagram } from './KeysDiagram';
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

      <SectionParts label="Guitar 2" sections={part.sections} sheet={sheet} onChange={sections => set({ sections })} />
    </div>
  );
}

/** A riff or tab, and a note, for each named part of the song; parts no longer in the sheet are kept and listed. */
export function SectionParts({ label, sections, sheet, onChange }: { label: string; sections: Record<string, SectionPart>; sheet: BarSheet; onChange: (s: Record<string, SectionPart>) => void }) {
  const names = sectionNames(sheet);
  const lost = unmatched({ sections }, sheet);
  const setSection = (name: string, v: SectionPart) => {
    const cur = { ...sections[name], ...v };
    const next = { ...sections };
    if (!cur.tab?.some(l => l.trim()) && !cur.note?.trim()) delete next[name]; else next[name] = cur;
    onChange(next);
  };
  return <>
    <h4>Riffs and notes per part</h4>
    {!names.length && <p className="muted small">The sheet has no named parts yet (Verse, Chorus…). Name them in the main sheet to add riffs.</p>}
    {names.map(n => {
      const sp = sections[n] ?? {};
      return (
        <div key={n} className="part-section">
          <strong>{n}</strong>
          <input value={sp.note ?? ''} placeholder="Note, e.g. let ring, eighths on the root" onChange={e => setSection(n, { note: e.target.value })} aria-label={`${label} note for ${n}`} />
          <textarea className="mono" rows={Math.max(2, (sp.tab?.length ?? 0) + 1)} value={(sp.tab ?? []).join('\n')} placeholder="Riff or tab: paste or type the tab lines" spellCheck={false}
            onChange={e => setSection(n, { tab: e.target.value ? e.target.value.split('\n') : [] })} aria-label={`${label} riff for ${n}`} />
        </div>
      );
    })}
    {lost.length > 0 && <div className="part-lost" role="status">
      <p className="small">Kept from parts that are no longer in the sheet (renamed or removed):</p>
      {lost.map(n => (
        <div key={n} className="row small">
          <strong>{n}</strong>
          <select defaultValue="" onChange={e => { const to = e.target.value; if (!to) return; const next = { ...sections, [to]: sections[n] }; delete next[n]; onChange(next); }} aria-label={`Give ${n} to`}>
            <option value="">Give to…</option>{names.filter(x => !sections[x]).map(x => <option key={x} value={x}>{x}</option>)}
          </select>
          <button className="small danger" onClick={() => { const next = { ...sections }; delete next[n]; onChange(next); }}>Delete</button>
        </div>
      ))}
    </div>}
  </>;
}

/** A bass: plays the root (or slash note) of each chord as it sounds; its tuning, and a riff or note per part. */
export function BassEditor({ part, sheet, main, onChange }: { part: BassPart | undefined; sheet: BarSheet; main: Props['main']; onChange: (p: BassPart | undefined) => void }) {
  if (!part) return (
    <div className="part-editor empty">
      <p className="muted">A bass plays along with the same bars: the root of each chord (or its slash note, G/B → B), where it is on the neck, and a riff per part. Bandmates pick “Bass” on their own device.</p>
      <button className="primary" onClick={() => onChange(newBassPart())}>+ Add a bass</button>
    </div>
  );
  const notes = [...new Map(barChordsUsed(sheet).map(c => {
    const shown = displayChord(c, main.transpose, main.simplify);
    return [bassNote(shown, main.capo) ?? '', shown] as const;
  }).filter(([n]) => n)).entries()];
  return (
    <div className="part-editor" aria-label="Bass">
      <div className="row part-head">
        <label className="field small-field">Tuning
          <select value={BASS_TUNINGS.some(t => t[0] === part.tuning) ? part.tuning : BASS_TUNINGS[0][0]} onChange={e => onChange({ ...part, tuning: e.target.value })} aria-label="Bass tuning">
            {BASS_TUNINGS.map(([v, l]) => <option key={v} value={v}>{l} ({v})</option>)}
          </select>
        </label>
        <span className="muted small">{main.capo ? `Notes as they sound: the main guitar's capo ${main.capo} is added.` : 'Notes as they sound.'}</span>
        <button className="small danger" onClick={() => confirm('Remove the bass part?') && onChange(undefined)}>Remove bass</button>
      </div>
      {notes.length > 0 && <div className="diagram-row" aria-label="Bass notes">
        {notes.map(([n]) => <BassDiagram key={n} note={n} tuning={part.tuning} size={84} />)}
      </div>}
      <SectionParts label="Bass" sections={part.sections} sheet={sheet} onChange={sections => onChange({ ...part, sections })} />
    </div>
  );
}

/** Keys: the chords as they sound, on a keyboard (bass note left hand, chord right hand); a riff or note per part. */
export function KeysEditor({ part, sheet, main, onChange }: { part: KeysPart | undefined; sheet: BarSheet; main: Props['main']; onChange: (p: KeysPart | undefined) => void }) {
  if (!part) return (
    <div className="part-editor empty">
      <p className="muted">Keys play along with the same bars: each chord as it sounds, on a keyboard (the bass note in the left hand, the chord around middle C), and a note or riff per part. Bandmates pick “Keys” on their own device.</p>
      <button className="primary" onClick={() => onChange(newKeysPart())}>+ Add keys</button>
    </div>
  );
  const chords = [...new Set(barChordsUsed(sheet).map(c => soundingChord(displayChord(c, main.transpose, main.simplify), main.capo)))];
  return (
    <div className="part-editor" aria-label="Keys">
      <div className="row part-head">
        <span className="muted small">{main.capo ? `Chords as they sound: the main guitar's capo ${main.capo} is added.` : 'Chords as they sound.'}</span>
        <button className="small danger" onClick={() => confirm('Remove the keys part?') && onChange(undefined)}>Remove keys</button>
      </div>
      {chords.length > 0 && <div className="diagram-row keys-row" aria-label="Keys chords">
        {chords.map(c => <KeysDiagram key={c} chord={c} size={150} />)}
      </div>}
      <SectionParts label="Keys" sections={part.sections} sheet={sheet} onChange={sections => onChange({ ...part, sections })} />
    </div>
  );
}

/** Pick a preset groove or the step size, for the song or one part of it. */
function GrooveTools({ groove, bpb, ts, onChange, label, fills }: { groove: Groove; bpb: number; ts?: string; onChange: (g: Groove) => void; label: string; fills?: boolean }) {
  const list = fills ? FILLS : PRESETS;
  return (
    <div className="row groove-tools">
      <select value="" onChange={e => { const p = list.find(x => x.id === e.target.value); if (p) onChange(p.make(bpb, ts)); }} aria-label={`${label} preset`}>
        <option value="">Start from…</option>{list.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
      <select value={groove.sub} onChange={e => onChange(setSub(groove, Number(e.target.value) as Sub, bpb))} aria-label={`${label} steps`}>
        <option value={2}>Eighths</option><option value={3}>Triplets</option><option value={4}>Sixteenths</option>
      </select>
    </div>
  );
}

/** Drums: a groove grid for the song, and its own for any part that plays differently; a note per part. */
export function DrumsEditor({ part, sheet, bpb, ts, onChange }: { part: DrumsPart | undefined; sheet: BarSheet; bpb: number; ts?: string; onChange: (p: DrumsPart | undefined) => void }) {
  if (!part) return (
    <div className="part-editor empty">
      <p className="muted">Drums play along with the same bars: a groove on a grid (hi-hat, snare, kick…) for the song, and a different one for any part that needs it, with a note per part. Bandmates pick “Drums” on their own device and see the groove with the beat moving through it.</p>
      <button className="primary" onClick={() => onChange(newDrumsPart(bpb, ts))}>+ Add drums</button>
    </div>
  );
  const names = sectionNames(sheet);
  const lostGrooves = [...new Set([...Object.keys(part.grooves), ...Object.keys(part.fills ?? {})])].filter(n => !names.includes(n));
  const setFill = (name: string, f: Groove | null | undefined) => { const fills = { ...part.fills }; if (f === undefined) delete fills[name]; else fills[name] = f; onChange({ ...part, fills }); };
  const setGroove = (name: string, g: Groove | undefined) => { const grooves = { ...part.grooves }; if (g) grooves[name] = g; else delete grooves[name]; onChange({ ...part, grooves }); };
  return (
    <div className="part-editor" aria-label="Drums">
      <div className="row part-head">
        <strong>Song groove</strong>
        <GrooveTools groove={part.groove} bpb={bpb} ts={ts} label="Song groove" onChange={groove => onChange({ ...part, groove })} />
        <button className="small danger" onClick={() => confirm('Remove the drums part?') && onChange(undefined)}>Remove drums</button>
      </div>
      <DrumGrid groove={part.groove} bpb={bpb} allLanes onChange={groove => onChange({ ...part, groove })} label="" />
      <div className="row part-head drum-fill-head">
        <label className="small own-groove"><input type="checkbox" checked={!!part.fill} onChange={e => onChange({ ...part, fill: e.target.checked ? FILLS[0].make(bpb, ts) : undefined })} aria-label="Fill at the end of each part" /> <strong>Fill at the end of each part</strong></label>
        {part.fill && <GrooveTools fills groove={part.fill} bpb={bpb} ts={ts} label="Song fill" onChange={fill => onChange({ ...part, fill })} />}
        <label className="small own-groove"><input type="checkbox" checked={!!part.crash} onChange={e => onChange({ ...part, crash: e.target.checked || undefined })} aria-label="Crash on the 1 of each new part" /> Crash on the 1 of each new part</label>
      </div>
      {part.fill && <DrumGrid groove={part.fill} bpb={bpb} allLanes onChange={fill => onChange({ ...part, fill })} label="" />}
      <div className="row part-head drum-fill-head">
        <label className="small own-groove"><input type="checkbox" checked={!!part.ending} onChange={e => onChange({ ...part, ending: e.target.checked ? FILLS[FILLS.length - 1].make(bpb, ts) : undefined })} aria-label="Ending on the last bar" /> <strong>Ending on the last bar</strong></label>
        {part.ending && <GrooveTools fills groove={part.ending} bpb={bpb} ts={ts} label="Ending" onChange={ending => onChange({ ...part, ending })} />}
        <label className="small own-groove"><input type="checkbox" checked={!!part.endHit} onChange={e => onChange({ ...part, endHit: e.target.checked || undefined })} aria-label="Final hit after the last bar" /> Final hit after the last bar (crash and kick where the song stops)</label>
      </div>
      {part.ending && <DrumGrid groove={part.ending} bpb={bpb} allLanes onChange={ending => onChange({ ...part, ending })} label="" />}
      {names.length > 0 && <h4>Parts that play differently</h4>}
      {names.map(n => {
        const g = part.grooves[n];
        return (
          <div key={n} className="part-section drum-section">
            <div className="row">
              <strong>{n}</strong>
              <label className="small own-groove"><input type="checkbox" checked={!!g} onChange={e => setGroove(n, e.target.checked ? { ...part.groove } : undefined)} aria-label={`${n} has its own groove`} /> Own groove</label>
              {g && <GrooveTools groove={g} bpb={bpb} ts={ts} label={`${n} groove`} onChange={x => setGroove(n, x)} />}
              {!g && <span className="muted small">Plays the song groove.</span>}
            </div>
            {g && <DrumGrid groove={g} bpb={bpb} allLanes onChange={x => setGroove(n, x)} label="" />}
            <div className="row">
              <span className="small">Fill at the end</span>
              <select value={!part.fills || !(n in part.fills) ? 'song' : part.fills[n] ? 'own' : 'none'} aria-label={`${n} fill`}
                onChange={e => setFill(n, e.target.value === 'song' ? undefined : e.target.value === 'none' ? null : { ...(part.fill ?? FILLS[0].make(bpb, ts)) })}>
                <option value="song">{part.fill ? 'Song fill' : 'None (no song fill)'}</option><option value="own">Own fill</option><option value="none">No fill</option>
              </select>
              {part.fills?.[n] && <GrooveTools fills groove={part.fills[n]!} bpb={bpb} ts={ts} label={`${n} fill`} onChange={x => setFill(n, x)} />}
            </div>
            {part.fills?.[n] && <DrumGrid groove={part.fills[n]!} bpb={bpb} allLanes onChange={x => setFill(n, x)} label="" />}
          </div>
        );
      })}
      {lostGrooves.length > 0 && <p className="muted small">Grooves and fills kept for parts no longer in the sheet: {lostGrooves.join(', ')}.</p>}
      <SectionParts label="Drums" sections={part.sections} sheet={sheet} onChange={sections => onChange({ ...part, sections })} />
    </div>
  );
}
