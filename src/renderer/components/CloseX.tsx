/**
 * A plain ✕ that closes a panel on the stage: no box or circle around it, always in the panel's top right corner
 * (same spot for the chords strip, the chord diagrams and the drum groove), and it fades with the other controls.
 */
export function CloseX({ onClick, label, tip }: { onClick: () => void; label: string; tip?: string }) {
  return (
    <button type="button" className="close-x controls" onClick={onClick} aria-label={label} data-tip={tip}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      </svg>
    </button>
  );
}
