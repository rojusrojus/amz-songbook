import { useEffect, useMemo, useState } from 'react';
import { coverThumb, coverUrl, normName, youtubeIdOf, type Cover } from '../../shared/covers';
import type { SongSummary } from '../../shared/model';
import { api } from '../api';
import { useApp } from '../App';
import { useCovers } from '../covers';
import { openLink } from './Library';

/** Library → AMZ covers: our own covers on YouTube (the same list for every account; only the owner changes it). */
export function CoversList({ songs, q }: { songs: SongSummary[]; q: string }) {
  const { covers, add, remove } = useCovers();
  const { go } = useApp();
  const [admin, setAdmin] = useState(false);
  useEffect(() => { void api.coversAdmin().then(setAdmin).catch(() => undefined); }, []);
  const shown = useMemo(() => covers.filter(c => !q || `${c.title} ${c.artist}`.toLowerCase().includes(q.toLowerCase())), [covers, q]);
  // The song in this library that the cover is of, to open it on the stage.
  const songOf = (c: Cover) => songs.find(s => s.hasSheet && normName(s.meta.title) === normName(c.title)
    && (!normName(c.artist) || !normName(s.meta.artist) || normName(s.meta.artist).includes(normName(c.artist)) || normName(c.artist).includes(normName(s.meta.artist))));
  return (
    <section className="covers" aria-label="AMZ covers">
      <p className="muted small">Our covers on YouTube, newest first. Tap one to watch it.{admin ? '' : ' New covers appear here as they come out.'}</p>
      {admin && <AddCover add={add} />}
      {!shown.length ? <p className="muted">{covers.length ? 'No cover matches the search.' : 'No covers yet.'}</p> : (
        <ul className="cover-grid">
          {shown.map(c => {
            const song = songOf(c);
            return (
              <li key={c.id} className="cover-card">
                <button className="cover-watch" onClick={() => openLink(coverUrl(c))} aria-label={`Watch ${c.title} on YouTube`}>
                  <img src={coverThumb(c)} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  <span className="cover-play" aria-hidden="true">▶</span>
                </button>
                <div className="cover-info">
                  <strong>{c.title}</strong>
                  <span className="muted small">{c.artist}{c.releasedOn ? ` · ${c.releasedOn}` : ''}</span>
                </div>
                <div className="row">
                  <button className="small" onClick={() => openLink(coverUrl(c))}>YouTube ↗</button>
                  {song && <button className="small" onClick={() => go({ name: 'stage', slug: song.meta.slug })}>▶ Stage</button>}
                  {admin && <button className="small danger" onClick={() => { if (confirm(`Remove “${c.title}” from AMZ covers for everyone?`)) void remove(c.id).catch(e => alert(String(e))); }} aria-label={`Remove ${c.title}`}>✕</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function AddCover({ add }: { add: ReturnType<typeof useCovers>['add'] }) {
  const [url, setUrl] = useState(''); const [title, setTitle] = useState(''); const [artist, setArtist] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const bad = !!url.trim() && !youtubeIdOf(url);
  return (
    <form className="add-cover" onSubmit={e => { e.preventDefault(); setBusy(true); setMsg('');
      add({ url, title, artist, releasedOn: date || null }).then(c => { setMsg(`Added “${c.title}”: every account sees it now.`); setUrl(''); setTitle(''); setArtist(''); })
        .catch(err => setMsg(err instanceof Error ? err.message : String(err))).finally(() => setBusy(false)); }}>
      <input value={url} onChange={e => setUrl(e.target.value)} placeholder="YouTube link of the new cover" aria-label="Cover YouTube link" required disabled={busy} />
      <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Song title" aria-label="Cover song title" required disabled={busy} />
      <input value={artist} onChange={e => setArtist(e.target.value)} placeholder="Original artist" aria-label="Cover artist" disabled={busy} />
      <input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="Cover release date" disabled={busy} />
      <button className="primary" disabled={busy || bad}>+ Add cover</button>
      {(bad || msg) && <span className="small" role="status" aria-label="Cover status">{bad ? 'That is not a YouTube video link.' : msg}</span>}
    </form>
  );
}
