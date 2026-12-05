import { LANES, MAIN_LANES, laneSteps, presetLabel, stepLabels, stepsOf, toggleHit, type Groove } from '../../shared/drums';

interface Props {
  groove: Groove;
  bpb: number;
  /** The step playing now (stage), or none. */
  at?: number | null;
  /** Editable: click a cell to add or remove a hit. */
  onChange?: (g: Groove) => void;
  /** Show every lane (editor) or only the main ones and those with hits (stage). */
  allLanes?: boolean;
  label?: string;
  size?: 'big' | 'small';
}

/** One bar of a groove: lanes (hi-hat, snare, kick…) by steps, counted 1 & 2 &; the step playing now is lit. */
export function DrumGrid({ groove, bpb, at = null, onChange, allLanes, label, size = 'big' }: Props) {
  const n = stepsOf(groove, bpb);
  const counts = stepLabels(groove.sub, bpb);
  const lanes = LANES.filter(l => allLanes || MAIN_LANES.includes(l.id) || laneSteps(groove, l.id, bpb).some(Boolean));
  const name = label ?? presetLabel(groove);
  return (
    <figure className={`drum-grid ${size} ${onChange ? 'edit' : ''}`} aria-label={`Drums${name ? `: ${name}` : ''}`}>
      {name && <figcaption>{name}</figcaption>}
      <div className="dg" style={{ gridTemplateColumns: `auto repeat(${n}, 1fr)` }}>
        <span />
        {counts.map((c, i) => <span key={i} className={`dg-count ${i % groove.sub === 0 ? 'beat' : ''} ${at === i ? 'now' : ''}`}>{c}</span>)}
        {lanes.map(l => {
          const steps = laneSteps(groove, l.id, bpb);
          return [
            <span key={l.id} className="dg-lane" title={l.label}>{size === 'small' ? l.short : l.label}</span>,
            ...steps.map((on, i) => {
              const cls = `dg-cell ${on ? 'on' : ''} ${i % groove.sub === 0 ? 'beat' : ''} ${at === i ? 'now' : ''} lane-${l.id}`;
              return onChange
                ? <button key={`${l.id}${i}`} className={cls} onClick={() => onChange(toggleHit(groove, l.id, i, bpb))} aria-pressed={on} aria-label={`${l.label} ${counts[i] || '·'} (step ${i + 1})`} />
                : <span key={`${l.id}${i}`} className={cls} aria-hidden="true" />;
            }),
          ];
        })}
      </div>
    </figure>
  );
}
