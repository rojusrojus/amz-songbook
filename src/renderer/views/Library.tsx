import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useClickAway } from '../useClickAway';
import { subscribe } from '../sync';
import { LANGUAGES, SHOW_LANGUAGE, STATUSES, STANDARD_TUNING, type Playlist, type SongSummary, type Status } from '../../shared/model';
import { matchesSearch } from '../../shared/search';
import { formatDuration } from '../../shared/takes';
import { api, isCloud, isDesktop } from '../api';
import { CloudChip } from '../cloud/CloudUi';
import { useApp } from '../App';
import { Checklist } from './Checklist';
import { Logo } from '../components/Logo';
import { ArtControls, useSongArt } from '../components/SongArt';
import { CoversList } from './Covers';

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
  // Filters take several choices at once: songs in any of the chosen statuses / languages. None chosen = all.
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [langs, setLangs] = useState<string[]>([]);
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x]);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>(() => { const k = localStorage.getItem('amz-sort') as SortKey | null; return k && k in SORTS && (SHOW_LANGUAGE || k !== 'language') ? k : 'status'; });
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
  // Playlists: chosen one is remembered; its songs show in its own order.
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  // Playlists chosen (several = their songs together; none = all songs; 'amz' = our YouTube covers, on its own).
  const [pls, setPls] = useState<string[]>(() => {
    const v = localStorage.getItem('amz-playlist') || '';
    try { const a = JSON.parse(v); if (Array.isArray(a)) return a.map(String); } catch { /* an id saved before */ }
    return v && v !== 'all' ? [v] : [];
  });
  const savePick = (ids: string[]) => { setPls(ids); localStorage.setItem('amz-playlist', JSON.stringify(ids)); };
  /** 'all': clear; 'amz': the covers page on its own; a playlist: add it, or take it away if chosen. */
  const pickPl = (id: string) => savePick(id === 'all' ? [] : id === 'amz' ? (pls.includes('amz') ? [] : ['amz']) : toggle(pls.filter(x => x !== 'amz'), id));
  const [naming, setNaming] = useState<{ id: string | null; name: string } | null>(null);
  const amz = pls.includes('amz'); // AMZ covers: our YouTube covers, not songs of this library
  const chosen = playlists.filter(p => pls.includes(p.id));
  // Exactly one playlist: its own order, ▲ ▼, Play set, rename, delete.
  const current = chosen.length === 1 ? chosen[0] : null;
  async function savePls(next: Playlist[]) { setPlaylists(next); try { setPlaylists(await api.savePlaylists(next)); } catch (e) { setError(String(e)); } }
  const toggleIn = (id: string, slug: string) => void savePls(playlists.map(p => (p.id !== id ? p : { ...p, slugs: p.slugs.includes(slug) ? p.slugs.filter(x => x !== slug) : [...p.slugs, slug] })));
  const move = (slug: string, d: number) => {
    if (!current) return;
    const i = current.slugs.indexOf(slug); const j = i + d;
    if (i < 0 || j < 0 || j >= current.slugs.length) return;
    const slugs = [...current.slugs]; [slugs[i], slugs[j]] = [slugs[j], slugs[i]];
    void savePls(playlists.map(p => (p.id === current.id ? { ...p, slugs } : p)));
  };
  function finishNaming() {
    if (!naming) return;
    const name = naming.name.trim(); if (!name) { setNaming(null); return; }
    if (naming.id) void savePls(playlists.map(p => (p.id === naming.id ? { ...p, name } : p)));
    else { const id = `pl-${Date.now().toString(36)}`; void savePls([...playlists, { id, name, slugs: [] }]); savePick([id]); }
    setNaming(null);
  }
  function deletePlaylist() {
    if (!current || !confirm(`Delete the playlist “${current.name}”? The songs stay in the library.`)) return;
    void savePls(playlists.filter(p => p.id !== current.id)); savePick(pls.filter(x => x !== current.id));
  }

  useEffect(() => { api.listSongs().then(setSongs).catch(e => setError(String(e))); api.listPlaylists().then(setPlaylists).catch(() => undefined); }, []);
  // Live updates from other devices (and the editor): reload what changed.
  useEffect(() => subscribe(e => {
    if (e.type !== 'changed') return;
    if (e.what === 'playlists') void api.listPlaylists().then(setPlaylists).catch(() => undefined);
    else if (e.what === 'song' || e.what === 'library') void api.listSongs().then(setSongs).catch(() => undefined);
  }), []);

  const shown = useMemo(() => {
    // Searching looks through every song (not only the playlist or status shown), words in any order.
    const searching = !!q.trim();
    const list = (songs ?? []).filter(s => searching ? matchesSearch(q, s.meta.title, s.meta.artist)
      : (!chosen.length || chosen.some(p => p.slugs.includes(s.meta.slug)))
        && (!statuses.length || statuses.includes(s.meta.status)) && (!langs.length || langs.includes(s.meta.language)));
    return current && !searching ? list.sort((a, b) => current.slugs.indexOf(a.meta.slug) - current.slugs.indexOf(b.meta.slug)) : list.sort(SORTS[sort].cmp);
  }, [songs, statuses, langs, q, sort, pls, playlists]); // eslint-disable-line react-hooks/exhaustive-deps
  const playSet = () => { const first = shown.find(s => s.hasSheet); if (first && current) go({ name: 'stage', slug: first.meta.slug, playlist: current.id }); };

  return (
    <main className="page" style={{ ['--art-opacity' as string]: String(settings.artOpacity ?? 0.2) }}>
      <header className="topbar">
        <div className="brand"><Logo size={34} /><div><h1>Songbook</h1><small>Acoustic Music Zone</small></div></div>
        <div className="row">
          <button onClick={() => go({ name: 'chords' })} title="Every chord: turn the wheel to a key, see shapes and notes, or name a chord from its frets">Chord wheel</button>
          <button onClick={() => setChecklist(c => !c)}>Checklist</button>
          {isCloud && <CloudChip />}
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
        {q.trim() && !amz && (chosen.length > 0 || statuses.length > 0) && <p className="muted small">Searching all songs (the playlist and status filters wait until the search is cleared).</p>}
      </section>

      <nav className="filters" aria-label="Filters">
        <div className="filter-row" role="group" aria-label="Playlist">
          <span className="filter-label">Playlist</span>
          <div className="chips">
            <button className={!amz && !chosen.length ? 'chip on' : 'chip'} onClick={() => pickPl('all')} aria-pressed={!amz && !chosen.length}>All songs</button>
            <button className={`chip amz-chip ${amz ? 'on' : ''}`} onClick={() => pickPl('amz')} aria-pressed={amz} title="Our covers on YouTube">▶ AMZ covers</button>
            {playlists.map(p => <button key={p.id} className={pls.includes(p.id) ? 'chip on pl-chip' : 'chip pl-chip'} onClick={() => pickPl(p.id)} aria-pressed={pls.includes(p.id)} title={pls.includes(p.id) ? 'Tap to take this playlist away' : 'Tap to show this playlist (tap more to show several together)'}>♫ {p.name} <small>{p.slugs.length}</small></button>)}
            {naming
              ? <input className="pl-name" autoFocus value={naming.name} placeholder="Playlist name" aria-label="Playlist name" onChange={e => setNaming({ ...naming, name: e.target.value })}
                  onKeyDown={e => { if (e.key === 'Enter') finishNaming(); if (e.key === 'Escape') setNaming(null); }} onBlur={finishNaming} />
              : <button className="chip" onClick={() => setNaming({ id: null, name: '' })}>+ New playlist</button>}
          </div>
          {chosen.length > 1 && !naming && <span className="muted small">{chosen.length} playlists together · pick just one for its order and ▶ Play set</span>}
          {current && !naming && <span className="row">
            <button className="primary small" disabled={!shown.some(s => s.hasSheet)} onClick={playSet}>▶ Play set</button>
            <button className="small" onClick={() => setNaming({ id: current.id, name: current.name })}>✎ Rename</button>
            <button className="small danger" onClick={deletePlaylist}>Delete playlist</button>
          </span>}
        </div>
        {!amz && <>
        {SHOW_LANGUAGE && <div className="filter-row" role="group" aria-label="Language">
          <span className="filter-label">Show language</span>
          <div className="chips">{['all', ...LANGUAGES].map(l => { const on = l === 'all' ? !langs.length : langs.includes(l); return <button key={l} className={on ? 'chip on' : 'chip'} onClick={() => setLangs(l === 'all' ? [] : toggle(langs, l))} aria-pressed={on}>{l === 'all' ? 'All' : l}</button>; })}</div>
        </div>}
        <div className="filter-row" role="group" aria-label="Status">
          <span className="filter-label">Show status</span>
          <div className="chips">{(['all', ...STATUSES] as const).map(s => { const on = s === 'all' ? !statuses.length : statuses.includes(s); return <button key={s} className={`chip st-chip-${s} ${on ? 'on' : ''}`} onClick={() => setStatuses(s === 'all' ? [] : toggle(statuses, s))} aria-pressed={on} title={s === 'all' ? 'Every status' : 'Tap more than one to show several statuses'}>{s === 'all' ? 'All' : s === 'uploaded' ? '★ uploaded' : s}</button>; })}</div>
        </div>
        <div className="filter-row">
          <label className="filter-label" htmlFor="lib-sort">Sort by</label>
          {current
            ? <select id="lib-sort" className="sort-select" disabled value="playlist"><option value="playlist">Playlist order (▲ ▼ on the cards)</option></select>
            : <select id="lib-sort" className="sort-select" value={sort} onChange={e => pickSort(e.target.value as SortKey)}>
              {(Object.keys(SORTS) as SortKey[]).filter(k => SHOW_LANGUAGE || k !== 'language').map(k => <option key={k} value={k}>{SORTS[k].label}</option>)}
            </select>}
          <span className="muted small">{shown.length} of {songs?.length ?? 0} songs</span>
          <button className={`chip ${showArt ? 'on' : ''}`} aria-pressed={showArt} onClick={() => void update({ showArt: !showArt })} title="Pictures behind the song cards">🖼 Pictures {showArt ? 'on' : 'off'}</button>
          {showArt && <label className="trim art-strength" title="How strongly the pictures show (alpha)">Strength {Math.round((settings.artOpacity ?? 0.2) * 100)}%<input type="range" min={0.05} max={0.7} step={0.05} value={settings.artOpacity ?? 0.2} onChange={e => void update({ artOpacity: Number(e.target.value) })} aria-label="Picture strength" /></label>}
        </div>
        </>}
      </nav>

      {error && <p className="error">{error}</p>}
      {amz ? <CoversList songs={songs ?? []} q={q.trim()} /> : !songs ? <p className="muted">Loading…</p> : !shown.length ? <p className="muted">{q.trim() ? `No songs match “${q.trim()}”.` : 'No songs here yet.'}</p> : (
        <ul className="song-grid">
          {shown.map(song => <SongCard key={song.meta.slug} song={song} online={settings.artwork !== false} show={showArt} setStatus={setSongStatus} playlists={playlists} current={current} toggleIn={toggleIn} move={move} />)}
        </ul>
      )}
    </main>
  );
}

function SongCard({ song, online, show, setStatus, playlists, current, toggleIn, move }: {
  song: SongSummary; online: boolean; show: boolean; setStatus: (slug: string, s: Status) => Promise<void>;
  playlists: Playlist[]; current: Playlist | null; toggleIn: (id: string, slug: string) => void; move: (slug: string, d: number) => void;
}) {
  const [plMenu, setPlMenu] = useState(false);
  const plRef = useRef<HTMLSpanElement>(null);
  const plBtn = useRef<HTMLButtonElement>(null);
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
          {/* Takes are no longer recorded on the stage; songs that already have some still show them. */}
          {takes > 0 && <p className="small">{`${takes} take${takes > 1 ? 's' : ''}`}
            {best && <> · best: <strong>take {best.take}</strong> {best.rating === 'keeper' ? '★' : '(OK)'} {formatDuration(best.durationSec)}, {best.start.slice(0, 16).replace('T', ' ')}</>}</p>}
          {!hasSheet && <p className="small note">No chord sheet yet: paste one in Edit to play it on the stage.</p>}
          <div className="row card-actions">
            {hasSheet ? <button className="primary" onClick={() => go({ name: 'stage', slug: m.slug, playlist: current?.id })}>▶ Stage</button>
              : <button className="primary" onClick={() => go({ name: 'edit', slug: m.slug })}>+ Add sheet</button>}
            <button onClick={() => go({ name: hasSheet ? 'edit' : 'stage', slug: m.slug })}>{hasSheet ? 'Edit' : '▶ Stage'}</button>
            {takes > 0 && <button onClick={() => go({ name: 'takes', slug: m.slug })}>Takes</button>}
            <span className="pl-wrap">
              <button ref={plBtn} className={plMenu ? 'on' : ''} onClick={() => setPlMenu(v => !v)} aria-expanded={plMenu} aria-label={`Playlists for ${m.title}`} data-panel-toggle data-tip="Add to a playlist">♫{playlists.some(p => p.slugs.includes(m.slug)) ? ' ✓' : '+'}</button>
              {plMenu && <PlMenu refEl={plRef} anchor={plBtn} onClose={() => setPlMenu(false)}>
                {playlists.length ? playlists.map(p => <label key={p.id} className="check"><input type="checkbox" checked={p.slugs.includes(m.slug)} onChange={() => toggleIn(p.id, m.slug)} /> {p.name}</label>)
                  : <span className="muted small">No playlists yet: + New playlist at the top.</span>}
              </PlMenu>}
            </span>
            {current && <span className="pl-order">
              <button className="small" onClick={() => move(m.slug, -1)} aria-label={`Move ${m.title} up`}>▲</button>
              <button className="small" onClick={() => move(m.slug, 1)} aria-label={`Move ${m.title} down`}>▼</button>
            </span>}
            <ArtControls a={a} online={online} />
          </div>
        </li>
  );
}

/**
 * A song's playlists menu. The card clips what sticks out of it (for its picture), so the menu sits on top of the
 * page instead, next to its button: above it when there's room, else below, always inside the window.
 */
function PlMenu({ refEl, anchor, onClose, children }: { refEl: RefObject<HTMLSpanElement | null>; anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode }) {
  useClickAway(refEl, onClose);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const b = anchor.current?.getBoundingClientRect(); const menu = refEl.current;
      if (!b || !menu) return;
      const w = menu.offsetWidth; const h = menu.offsetHeight;
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, b.left));
      const top = b.top - h - 6 >= 8 ? b.top - h - 6 : Math.max(8, Math.min(window.innerHeight - h - 8, b.bottom + 6));
      setPos({ left, top });
    };
    place();
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchor, refEl]);
  return createPortal(
    <span className="pl-menu floating" ref={refEl} role="group" aria-label="Playlists" style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}>{children}</span>,
    document.body);
}
