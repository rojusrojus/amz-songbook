import { useState } from 'react';
import { isChord, isNoChord } from '../../shared/chords';

/** Type a chord name (the Mac app has no prompt dialogs): Enter or Add; checks it is a chord. */
export function ChordInput({ onPick, autoFocus, onCancel }: { onPick: (name: string) => void; autoFocus?: boolean; onCancel?: () => void }) {
  const [v, setV] = useState('');
  const [bad, setBad] = useState(false);
  const submit = () => {
    const n = v.trim();
    if (!n) return;
    if (!isChord(n) && !isNoChord(n)) { setBad(true); return; }
    onPick(isNoChord(n) ? 'N.C.' : n); setV(''); setBad(false);
  };
  return (
    <span className="chord-input">
      <input value={v} size={7} placeholder="Am7…" autoFocus={autoFocus} aria-label="Type a chord" aria-invalid={bad}
        onChange={e => { setV(e.target.value); setBad(false); }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } if (e.key === 'Escape') { e.stopPropagation(); onCancel?.(); } }} />
      <button className="small" type="button" onClick={submit}>Add</button>
      {bad && <span className="error small">not a chord</span>}
    </span>
  );
}
