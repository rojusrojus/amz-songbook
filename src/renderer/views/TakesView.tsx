import { useEffect, useState } from 'react';
import type { Rating, SongMeta, Take } from '../../shared/model';
import { bestTake, formatDuration, takesToCsv } from '../../shared/takes';
import { api, isDesktop } from '../api';
import { useApp } from '../App';

const LABEL: Record<Rating, string> = { keeper: '★ Keeper', ok: 'OK', flubbed: 'Flubbed', '': '—' };

export function download(name: string, text: string, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function TakesView({ slug }: { slug: string }) {
  const { go } = useApp();
  const [meta, setMeta] = useState<SongMeta | null>(null);
  const [takes, setTakes] = useState<Take[]>([]);
  const [keepers, setKeepers] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    void api.getSong(slug).then(s => setMeta(s.meta));
    void api.listTakes(slug).then(setTakes);
  }, [slug]);

  const save = async (next: Take[]) => { setTakes(next); await api.saveTakes(slug, next); };
  const change = (n: number, p: Partial<Take>) => save(takes.map(t => (t.take === n ? { ...t, ...p } : t)));
  const best = bestTake(takes);
  const shown = [...takes].reverse().filter(t => !keepers || t.rating === 'keeper');

  async function exportAll() {
    if (isDesktop) { const p = await api.exportTakes(); if (p) setMsg(`Saved ${p}`); }
    else download('AMZ takes.csv', await api.allTakesCsv());
  }

  return (
    <main className="page">
      <header className="topbar">
        <button onClick={() => go({ name: 'library' })}>← Library</button>
        <h1>Takes · {meta?.title ?? slug}</h1>
        <div className="row">
          <button onClick={() => go({ name: 'stage', slug })}>▶ Stage</button>
          <button onClick={() => download(`${slug}.csv`, takesToCsv(takes))}>This song’s CSV</button>
          <button onClick={() => void exportAll()}>Export all takes</button>
        </div>
      </header>
      {msg && <p className="note">{msg}</p>}
      <p className="row">
        <label className="toggle"><input type="checkbox" checked={keepers} onChange={e => setKeepers(e.target.checked)} /> Keepers only</label>
        {best && <span>Best so far: <strong>take {best.take}</strong> ({LABEL[best.rating]}, {formatDuration(best.durationSec)})</span>}
        <span className="muted small">Saved in takes/{slug}.csv</span>
      </p>
      {!shown.length ? <p className="muted">No takes yet. Press “● New take” on the stage.</p> : (
        <table className="takes">
          <thead><tr><th>#</th><th>Started</th><th>Length</th><th>Spot</th><th>Rating</th><th>Note</th><th /></tr></thead>
          <tbody>{shown.map(t => (
            <tr key={t.take} className={`r-${t.rating}`}>
              <td>{t.take}</td><td>{t.start.replace('T', ' ').slice(0, 19)}</td><td>{formatDuration(t.durationSec)}</td><td>{t.spot}</td>
              <td><span className="row">{(['keeper', 'ok', 'flubbed'] as Rating[]).map(r => <button key={r} className={`small ${t.rating === r ? 'on' : ''}`} onClick={() => void change(t.take, { rating: r })}>{LABEL[r]}</button>)}</span></td>
              <td><input defaultValue={t.note} onBlur={e => e.target.value !== t.note && void change(t.take, { note: e.target.value })} aria-label={`Note for take ${t.take}`} /></td>
              <td><button className="small danger" onClick={() => confirm(`Delete take ${t.take}?`) && void save(takes.filter(x => x.take !== t.take))}>Delete</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </main>
  );
}
