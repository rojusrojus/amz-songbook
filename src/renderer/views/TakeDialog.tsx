import { useState } from 'react';
import { SPOTS, type Rating, type SongMeta } from '../../shared/model';
import { formatDuration } from '../../shared/takes';
import { api } from '../api';

/** After a take: rate it (★ Keeper / OK / Flubbed), add a short note, and append it to takes/<slug>.csv. */
export function TakeDialog({ slug, meta, finished, onDone }: { slug: string; meta: SongMeta; finished: { start: string; durationSec: number }; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [spot, setSpot] = useState(meta.spot);
  const [error, setError] = useState('');

  async function save(rating: Rating) {
    try {
      const takes = await api.listTakes(slug);
      const n = takes.reduce((m, t) => Math.max(m, t.take), 0) + 1;
      await api.saveTakes(slug, [...takes, { take: n, start: finished.start, durationSec: finished.durationSec, spot, rating, note: note.trim() }]);
      onDone();
    } catch (e) { setError(String(e)); }
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Rate this take">
      <div className="panel">
        <h3>Take finished · {formatDuration(finished.durationSec)}</h3>
        <p className="muted small">Started {finished.start.replace('T', ' ').slice(0, 19)} (match it to the camera and DAW files)</p>
        <label>Note<input autoFocus value={note} maxLength={200} onChange={e => setNote(e.target.value)} placeholder="bridge rushed, dog barked…" /></label>
        <label>Spot<input list="take-spots" value={spot} onChange={e => setSpot(e.target.value)} /><datalist id="take-spots">{SPOTS.map(s => <option key={s} value={s} />)}</datalist></label>
        {error && <p className="error">{error}</p>}
        <div className="row rating">
          <button className="keeper" onClick={() => void save('keeper')}>★ Keeper</button>
          <button onClick={() => void save('ok')}>OK</button>
          <button className="flubbed" onClick={() => void save('flubbed')}>Flubbed</button>
          <button className="small" onClick={onDone}>Discard</button>
        </div>
      </div>
    </div>
  );
}
