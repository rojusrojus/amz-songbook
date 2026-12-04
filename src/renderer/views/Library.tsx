import { useEffect, useMemo, useState } from 'react';
import { LANGUAGES, STATUSES, STANDARD_TUNING, type SongSummary, type Status } from '../../shared/model';
import { formatDuration } from '../../shared/takes';
import { api, isDesktop } from '../api';
import { useApp } from '../App';
import { Checklist } from './Checklist';
import { Logo } from '../components/Logo';
import { ArtControls, useSongArt } from '../components/SongArt';

const LOOKUP = [
  { name: 'Ultimate Guitar', url: (q: string) => `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}` },
  { name: 'Google', url: (q: string) => `https://www.google.com/search?q=${encodeURIComponent(`${q} chords`)}` },
  { name: 'Chordify', url: (q: string) => `https://chordify.net/search/${encodeURIComponent(q)}` },
  { name: 'E-Chords', url: (q: string) => `https://www.e-chords.com/search-all/${encodeURIComponent(q)}` },
];

export function openLink(url: string) {
  if (isDesktop) void api.openExternal(url); else window.open(url, '_blank', 'noopener');
}

const byTitle = (a: SongSummary, b: SongSummary) => a.meta.title.localeCompare(b.meta.title);
const statusRank = (s: SongSummary) => STATUSES.indexOf(s.meta.status);
const langRank = (s: SongSummary) => { const i = (LANGUAGES as readonly string[]).indexOf(s.meta.language); return i < 0 ? 99 : i; };
const SORTS = {
  status: { label: 'Status (loaded → uploaded)', cmp: (a: SongSummary, b: SongSummary) => statusRank(a) - statusRank(b) || byTitle(a, b) },
  language: { label: 'Language', cmp: (a: SongSummary, b: SongSummary) => langRank(a) - langRank(b) || a.meta.language.localeCompare(b.meta.language) || statusRank(a) - statusRank(b) || byTitle(a, b) },
  title: { label: 'Title A–Z', cmp: byTitle },
  artist: { label: 'Artist A–Z', cmp: (a: SongSummary, b: SongSummary) => a.meta.artist.localeCompare(b.meta.artist) || byTitle(a, b) },
  recent: { label: 'Recently changed', cmp: (a: SongSummary, b: SongSummary) => b.meta.updatedAt.localeCompare(a.meta.updatedAt) },
} as const;
type SortKey = keyof typeof SORTS;

export function Library() {
  const { go, settings, update } = useApp();
  const showArt = settings.showArt !== false;
  const [songs, setSongs] = useState<SongSummary[] | null>(null);
  const [status, setStatus] = useState<Status | 'all'>('all');
  const [lang, setLang] = useState<string>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>(() => (localStorage.getItem('amz-sort') as SortKey) || 'status');
  const pickSort = (k: SortKey) => { setSort(k); localStorage.setItem('amz-sort', k); };
  /** Change a song's status right on its card (saved at once, metadata only). */
  async function setSongStatus(slug: string, next: Status) {
    const s = songs?.find(x => x.meta.slug === slug); if (!s) return;
    setSongs(list => list && list.map(x => (x.meta.slug === slug ? { ...x, meta: { ...x.meta, status: next } } : x)));
    try { const saved = await api.saveSong({ ...s.meta, status: next }, null); setSongs(list => list && list.map(x => (x.meta.slug === slug ? { ...x, meta: saved } : x))); }
    catch (e) { setError(String(e)); setSongs(list => list && list.map(x => (x.meta.slug === slug ? s : x))); }
  }
  const [error, setError] = useState('');
  const [checklist, setChecklist] = useState(false);

  useEffect(() => { api.listSongs().then(setSongs).catch(e => setError(String(e))); }, []);

  const shown = useMemo(() => (songs ?? []).filter(s =>
    (status === 'all' || s.meta.status === status) && (lang === 'all' || s.meta.language === lang)
    && (!q || `${s.meta.title} ${s.meta.artist}`.toLowerCase().includes(q.toLowerCase()))).sort(SORTS[sort].cmp), [songs, status, lang, q, sort]);

  return (
    <main className="page" style={{ ['--art-opacity' as string]: String(settings.artOpacity ?? 0.2) }}>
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
        <div className="filter-row" role="group" aria-label="Language">
          <span className="filter-label">Show language</span>
          <div className="chips">{['all', ...LANGUAGES].map(l => <button key={l} className={lang === l ? 'chip on' : 'chip'} onClick={() => setLang(l)} aria-pressed={lang === l}>{l === 'all' ? 'All' : l}</button>)}</div>
        </div>
        <div className="filter-row" role="group" aria-label="Status">
          <span className="filter-label">Show status</span>
          <div className="chips">{(['all', ...STATUSES] as const).map(s => <button key={s} className={`chip st-chip-${s} ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)} aria-pressed={status === s}>{s === 'all' ? 'All' : s === 'uploaded' ? '★ uploaded' : s}</button>)}</div>
        </div>
        <div className="filter-row">
          <label className="filter-label" htmlFor="lib-sort">Sort by</label>
          <select id="lib-sort" className="sort-select" value={sort} onChange={e => pickSort(e.target.value as SortKey)}>
            {(Object.keys(SORTS) as SortKey[]).map(k => <option key={k} value={k}>{SORTS[k].label}</option>)}
          </select>
          <span className="muted small">{shown.length} of {songs?.length ?? 0} songs</span>
          <button className={`chip ${showArt ? 'on' : ''}`} aria-pressed={showArt} onClick={() => void update({ showArt: !showArt })} title="Pictures behind the song cards">🖼 Pictures {showArt ? 'on' : 'off'}</button>
          {showArt && <label className="trim art-strength" title="How strongly the pictures show (alpha)">Strength {Math.round((settings.artOpacity ?? 0.2) * 100)}%<input type="range" min={0.05} max={0.7} step={0.05} value={settings.artOpacity ?? 0.2} onChange={e => void update({ artOpacity: Number(e.target.value) })} aria-label="Picture strength" /></label>}
        </div>
      </nav>

      {error && <p className="error">{error}</p>}
      {!songs ? <p className="muted">Loading…</p> : !shown.length ? <p className="muted">No songs here yet.</p> : (
        <ul className="song-grid">
          {shown.map(song => <SongCard key={song.meta.slug} song={song} online={settings.artwork !== false} show={showArt} setStatus={setSongStatus} />)}
        </ul>
      )}
    </main>
  );
}

function SongCard({ song, online, show, setStatus }: { song: SongSummary; online: boolean; show: boolean; setStatus: (slug: string, s: Status) => Promise<void> }) {
  const { go } = useApp();
  const { meta: m, takes, best, hasSheet } = song;
  const a = useSongArt(m.slug, online && show);
  return (
        <li className={`song-card st-${m.status} ${show && a.art ? 'has-art' : ''}`} style={show && a.art ? { ['--art' as string]: `url("${a.art.url}")` } : undefined}>
          <div className="song-head">
            <div><h2>{m.title}</h2><p className="muted">{m.artist}</p></div>
            <select className={`status status-select s-${m.status}`} value={m.status} aria-label={`Status of ${m.title}`} onChange={e => void setStatus(m.slug, e.target.value as Status)}>
              {STATUSES.map(t => <option key={t} value={t}>{t === 'uploaded' ? '★ uploaded' : t}</option>)}
            </select>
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
          <div className="row card-actions">
            {hasSheet ? <button className="primary" onClick={() => go({ name: 'stage', slug: m.slug })}>▶ Stage</button>
              : <button className="primary" onClick={() => go({ name: 'edit', slug: m.slug })}>+ Add sheet</button>}
            <button onClick={() => go({ name: hasSheet ? 'edit' : 'stage', slug: m.slug })}>{hasSheet ? 'Edit' : '▶ Stage'}</button>
            <button onClick={() => go({ name: 'takes', slug: m.slug })}>Takes</button>
            <ArtControls a={a} online={online} />
          </div>
        </li>
  );
}
