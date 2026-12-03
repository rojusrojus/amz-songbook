import { useEffect, useMemo, useState } from 'react';
import { LANGUAGES, STATUSES, STANDARD_TUNING, type SongSummary, type Status } from '../../shared/model';
import { formatDuration } from '../../shared/takes';
import { api, isDesktop } from '../api';
import { useApp } from '../App';
import { Checklist } from './Checklist';
import { Logo } from '../components/Logo';

const LOOKUP = [
  { name: 'Ultimate Guitar', url: (q: string) => `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}` },
  { name: 'Google', url: (q: string) => `https://www.google.com/search?q=${encodeURIComponent(`${q} chords`)}` },
  { name: 'Chordify', url: (q: string) => `https://chordify.net/search/${encodeURIComponent(q)}` },
  { name: 'E-Chords', url: (q: string) => `https://www.e-chords.com/search-all/${encodeURIComponent(q)}` },
];

export function openLink(url: string) {
  if (isDesktop) void api.openExternal(url); else window.open(url, '_blank', 'noopener');
}

export function Library() {
  const { go } = useApp();
  const [songs, setSongs] = useState<SongSummary[] | null>(null);
  const [status, setStatus] = useState<Status | 'all'>('all');
  const [lang, setLang] = useState<string>('all');
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [checklist, setChecklist] = useState(false);

  useEffect(() => { api.listSongs().then(setSongs).catch(e => setError(String(e))); }, []);

  const shown = useMemo(() => (songs ?? []).filter(s =>
    (status === 'all' || s.meta.status === status) && (lang === 'all' || s.meta.language === lang)
    && (!q || `${s.meta.title} ${s.meta.artist}`.toLowerCase().includes(q.toLowerCase()))), [songs, status, lang, q]);

  return (
    <main className="page">
      <header className="topbar">
        <div className="brand"><Logo size={34} /><div><h1>AMZ Songbook</h1><small>Acoustic Music Zone</small></div></div>
        <div className="row">
          <button onClick={() => setChecklist(c => !c)}>Checklist</button>
          <button onClick={() => go({ name: 'settings' })}>Settings</button>
          <button className="primary" onClick={() => go({ name: 'edit', slug: null })}>+ New song</button>
        </div>
      </header>

      {checklist && <Checklist onClose={() => setChecklist(false)} />}

      <section className="lookup">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search: artist + title" aria-label="Search songs or look up chords" />
        {q.trim() && <div className="row wrap">
          <span className="muted">Find chords on:</span>
          {LOOKUP.map(l => <button key={l.name} className="link" onClick={() => openLink(l.url(q.trim()))}>{l.name} ↗</button>)}
          <span className="muted small">Copy the sheet there, then + New song → paste.</span>
        </div>}
      </section>

      <nav className="filters" aria-label="Filters">
        <div className="chips" role="group" aria-label="Playlist">
          {['all', ...LANGUAGES].map(l => <button key={l} className={lang === l ? 'chip on' : 'chip'} onClick={() => setLang(l)}>{l === 'all' ? 'All languages' : l}</button>)}
        </div>
        <div className="chips" role="group" aria-label="Status">
          {(['all', ...STATUSES] as const).map(s => <button key={s} className={`chip st-chip-${s} ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>{s === 'all' ? 'Any status' : s === 'uploaded' ? '★ uploaded' : s}</button>)}
        </div>
      </nav>

      {error && <p className="error">{error}</p>}
      {!songs ? <p className="muted">Loading…</p> : !shown.length ? <p className="muted">No songs here yet.</p> : (
        <ul className="song-grid">
          {shown.map(({ meta: m, takes, best, hasSheet }) => (
            <li key={m.slug} className={`song-card st-${m.status}`}>
              <div className="song-head">
                <div><h2>{m.title}</h2><p className="muted">{m.artist}</p></div>
                <span className={`status s-${m.status}`}>{m.status === 'uploaded' ? '★ ' : ''}{m.status}</span>
              </div>
              <p className="facts">
                {m.key && <span>Key {m.key}</span>}
                {m.capo > 0 && <span>Capo {m.capo}</span>}
                {m.tuning !== STANDARD_TUNING && <span>{m.tuning}</span>}
                <span>{m.bpm} BPM · {m.timeSignature}</span>
                {m.transpose !== 0 && <span>Transpose {m.transpose > 0 ? '+' : ''}{m.transpose}</span>}
                {m.spot && <span>{m.spot}</span>}
              </p>
              <p className="small">{takes ? `${takes} take${takes > 1 ? 's' : ''}` : 'No takes yet'}
                {best && <> · best: <strong>take {best.take}</strong> {best.rating === 'keeper' ? '★' : '(OK)'} {formatDuration(best.durationSec)}, {best.start.slice(0, 16).replace('T', ' ')}</>}</p>
              {!hasSheet && <p className="small note">No chord sheet yet: paste one in Edit to play it on the stage.</p>}
              <div className="row">
                {hasSheet ? <button className="primary" onClick={() => go({ name: 'stage', slug: m.slug })}>▶ Stage</button>
                  : <button className="primary" onClick={() => go({ name: 'edit', slug: m.slug })}>+ Add sheet</button>}
                <button onClick={() => go({ name: hasSheet ? 'edit' : 'stage', slug: m.slug })}>{hasSheet ? 'Edit' : '▶ Stage'}</button>
                <button onClick={() => go({ name: 'takes', slug: m.slug })}>Takes</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
