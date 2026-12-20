import { useEffect, useMemo, useRef, useState } from 'react';
import { barChordsUsed, isBeforeStart, isPlayed, legacyToBars, loadBarSheet, serializeBarSheet, type BarSheet } from '../../shared/bars';
import { displayChord, simplifyChord, transposeChord } from '../../shared/chords';
import { importSheet } from '../../shared/importer';
import { LANGUAGES, SHOW_LANGUAGE, newMeta, SPOTS, STATUSES, TIME_SIGNATURES, type SongMeta } from '../../shared/model';
import { History, setRowStart, setRowStop } from '../../shared/rhythmOps';
import { fromUG, toUG, ugWarnings } from '../../shared/ugText';
import { download } from './TakesView';
import { beatsPerBar } from '../../shared/timing';
import { shapeAt } from '../../shared/shapes';
import { serializeParts, type SongParts } from '../../shared/parts';
import { BassEditor, DrumsEditor, KeysEditor, PartEditor } from '../components/PartEditor';
import { setShapePref, shapeCtx, shapesOffReason, spotShapeStepper } from '../stage/shapes';
import { api, isCloud, isDesktop, onlineImport } from '../api';
import { isPdf, pdfToText } from '../import/pdf';
import { useApp } from '../App';
import { SongChords } from '../components/SongChords';
import { BarRow } from '../components/BarRow';
import { RhythmEditor } from '../components/RhythmEditor';
import { ChordHover } from '../components/ChordHover';
import { WordMenu } from '../components/WordMenu';
import { RowEditor } from '../components/RowEditor';
import type { WordClick } from '../components/BarRow';

export const TUNINGS: [string, string][] = [
  ['E A D G B E', 'Standard'], ['Eb Ab Db Gb Bb Eb', 'Half step down'], ['D G C F A D', 'Whole step down'], ['D A D G B E', 'Drop D'],
  ['D A D F# B E', 'D A D F# B E (How Low)'], ['D A D G A D', 'DADGAD'], ['D G D G B D', 'Open G'], ['D A D F# A D', 'Open D'],
];

/** Rewrite every chord in a sheet. */
function mapChords(sheet: BarSheet, f: (c: string) => string): BarSheet {
  // A chord's own shape (and a part's shapes) belong to the old name: a renamed chord goes back to its usual shape.
  const m = <T extends { name: string; shape?: string }>(c: T): T => { if (c.name === 'N.C.') return c; const name = f(c.name); if (name === c.name) return c; const { shape: _, ...rest } = c; return { ...rest, name } as T; };
  return { ...sheet, sections: sheet.sections.map(({ defines: _d, ...s }) => ({ ...s, rows: s.rows.map(r => ({ ...r, ...(r.pickup ? { pickup: { ...r.pickup, chords: r.pickup.chords.map(m) } } : {}), bars: r.bars.map(b => ({ ...b, chords: b.chords.map(m) })) })) })) };
}

export function SongEdit({ slug }: { slug: string | null }) {
  const { go, settings, update } = useApp();
  // Find chords online: the Mac app reads the pages itself; the web app through the "chords" function.
  const canFind = onlineImport || isCloud;
  const [meta, setMeta] = useState<SongMeta>(() => ({ ...newMeta({ title: '' }), slug: '' }));
  const [cho, setCho] = useState('');
  const [paste, setPaste] = useState('');
  const [link, setLink] = useState('');
  const [msg, setMsg] = useState(''); const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.searchChords>> | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false); // new song: the search again after something was imported
  const [parts, setParts] = useState<SongParts>({});
  const [saved, setSaved] = useState(''); // what was last loaded or saved, to spot unsaved changes
  const titleRef = useRef<HTMLInputElement>(null);
  const snapshot = (m: SongMeta, c: string, p: SongParts) => JSON.stringify([serializeParts(p), m.title, m.artist, m.key, m.tuning, m.capo, m.transpose, m.simplify, m.chordsAreShapes, m.bpm, m.timeSignature, m.status, m.language, m.spot, m.notes, c]);

  useEffect(() => { if (slug) api.getSong(slug).then(s => { setMeta(s.meta); setCho(s.cho); setParts(s.parts ?? {}); setSaved(snapshot(s.meta, s.cho, s.parts ?? {})); }).catch(e => setError(String(e))); else setSaved(snapshot(meta, '', {})); }, [slug]);
  const dirty = saved !== '' && snapshot(meta, cho, parts) !== saved;

  // ---- sheet edits save themselves ----
  // Changes to the sheet (row editor, bar menu, rhythm editor, chord shapes, Ultimate Guitar text, undo/redo) are
  // written to the song a moment after you make them, with whatever else on the page has changed: no Save needed, so
  // clicking straight on to another row or leaving the page never loses them. A new song still needs Save once (it
  // has no file yet). Same on the web and the Mac.
  const latest = useRef({ slug, meta, cho, parts, saved }); latest.current = { slug, meta, cho, parts, saved };
  const autoFor = useRef<string | null>(null); // the song with sheet edits not written yet
  const autoTimer = useRef(0);
  const autoChain = useRef<Promise<void>>(Promise.resolve());
  const [autoBusy, setAutoBusy] = useState(false);
  const markAutosave = () => { if (slug) { autoFor.current = slug; setAutoBusy(true); } };
  /** Write pending sheet edits now; resolves once everything asked for so far is saved. */
  const flushAutosave = (): Promise<void> => {
    window.clearTimeout(autoTimer.current);
    const forSlug = autoFor.current; autoFor.current = null;
    if (forSlug) {
      autoChain.current = autoChain.current.then(async () => {
        const { slug: now, meta: m, cho: c, parts: p } = latest.current;
        if (now !== forSlug || !m.title.trim()) return; // another song is open now, or no title to save under
        try {
          const done = await api.saveSong({ ...m, title: m.title.trim(), artist: m.artist.trim() }, c);
          await api.saveParts(done.slug, p);
          const snap = snapshot(m, c, p); latest.current.saved = snap; setSaved(snap);
        } catch (e) { setError(`Could not save the change: ${e instanceof Error ? e.message : String(e)}`); }
      }).finally(() => { if (!autoFor.current) setAutoBusy(false); });
    }
    return autoChain.current;
  };
  useEffect(() => {
    if (!autoFor.current) return;
    window.clearTimeout(autoTimer.current);
    autoTimer.current = window.setTimeout(() => void flushAutosave(), 300);
  }, [cho]);
  // Leaving the editor (or the app) writes what's pending straight away.
  useEffect(() => {
    const now = () => void flushAutosave();
    window.addEventListener('pagehide', now);
    return () => { window.removeEventListener('pagehide', now); now(); };
  }, []);
  /** Unsaved changes after pending sheet edits are written (other fields still need Save). */
  const stillDirty = async () => { await flushAutosave(); const l = latest.current; return l.saved !== '' && snapshot(l.meta, l.cho, l.parts) !== l.saved; };
  const newSong = async () => { if (!(await stillDirty()) || confirm('This song has unsaved changes. Start a new song without saving?')) go({ name: 'edit', slug: null }); };
  const leave = async () => { if (!(await stillDirty()) || confirm('This song has unsaved changes. Leave without saving?')) go({ name: 'library' }); };
  const openStage = async () => { if (slug && (!(await stillDirty()) || confirm('Unsaved changes. Open the stage anyway?'))) go({ name: 'stage', slug }); };

  const sheet = useMemo(() => loadBarSheet(cho, meta), [cho, meta.timeSignature]);
  const bpb = beatsPerBar(meta.timeSignature);
  const writeSheet = (sh: BarSheet) => serializeBarSheet({ ...sh, meta: { title: meta.title.trim() || undefined, artist: meta.artist.trim() || undefined, key: meta.key || undefined, capo: meta.capo || undefined, tuning: meta.tuning, bpm: meta.bpm, timeSignature: meta.timeSignature } }, meta.timeSignature);
  // Rhythm editor: one row open at a time; undo/redo over the sheet text.
  const [rhythmAt, setRhythmAt] = useState<{ s: number; r: number } | null>(null);
  const [wordAt, setWordAt] = useState<{ s: number; r: number; click: WordClick } | null>(null);
  const [rowAt, setRowAt] = useState<{ s: number; r: number } | null>(null);
  // The Ultimate Guitar tab: chords-over-lyrics text kept in sync with the song both ways.
  const [sheetTab, setSheetTab] = useState<'bars' | 'ug' | 'guitar2' | 'bass' | 'keys' | 'drums'>('bars');
  const [ugText, setUgText] = useState('');
  const [msgUg, setMsgUg] = useState('');
  const ugFocused = useRef(false); const ugTimer = useRef(0); const ugRef = useRef<HTMLTextAreaElement>(null);
  const hist = useRef(new History<string>(''));
  const [, bump] = useState(0);
  /** `merge`: typing in one row (one undo step for the run). */
  const applyRhythm = (next: BarSheet, merge?: string) => { const text = writeSheet(next); hist.current.push(text, merge); setCho(text); bump(x => x + 1); markAutosave(); };
  const undoRhythm = () => { setCho(hist.current.undo()); bump(x => x + 1); markAutosave(); };
  const redoRhythm = () => { setCho(hist.current.redo()); bump(x => x + 1); markAutosave(); };
  useEffect(() => { if (hist.current.present !== cho && !hist.current.canUndo && !hist.current.canRedo) hist.current.reset(cho); }, [cho]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(rhythmAt || rowAt || wordAt) || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
      e.preventDefault(); if (e.shiftKey) redoRhythm(); else undoRhythm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const set = <K extends keyof SongMeta>(k: K, v: SongMeta[K]) => setMeta(m => ({ ...m, [k]: v }));

  function doImport(text: string) {
    setError(''); setMsg('');
    if (!text.trim()) { setError('Paste a chord sheet first.'); return; }
    const s = importSheet(text);
    const lines = s.sections.reduce((n, x) => n + x.lines.length, 0);
    if (!lines) { setError('Nothing recognisable in that text.'); return; }
    // Metadata found in the sheet fills empty or default fields.
    setMeta(m => ({
      ...m,
      title: m.title || s.meta.title || '', artist: m.artist || s.meta.artist || '', key: s.meta.key ?? m.key,
      capo: s.meta.capo ?? m.capo, tuning: s.meta.tuning ?? m.tuning, bpm: s.meta.bpm ?? m.bpm, timeSignature: s.meta.timeSignature ?? m.timeSignature,
    }));
    const ts = s.meta.timeSignature ?? meta.timeSignature;
    const sheetText = serializeBarSheet(legacyToBars({ ...s, meta: {} }, { timeSignature: ts, barOverrides: {} }), ts);
    hist.current.reset(sheetText); setRhythmAt(null);
    setCho(sheetText);
    setMsg(`Imported ${s.sections.length} section${s.sections.length === 1 ? '' : 's'}, ${lines} lines${s.meta.capo !== undefined ? `, capo ${s.meta.capo}` : ''}${s.meta.tuning ? `, tuning ${s.meta.tuning}` : ''}. Check the preview, fix anything in the ChordPro box, then Save.`);
  }

  /** A chord sheet the user saved as a text file (from any chord site, or ChordPro): read it and import, like a paste. */
  async function openSheetFile(f: File) {
    setError(''); setMsg('');
    const head = new Uint8Array(await f.slice(0, 8).arrayBuffer());
    if (isPdf(f, head)) {
      // A PDF saved from a chord site, Word or Google Docs (text, not a scan): read its text and import it.
      if (f.size > 15_000_000) { setError('That PDF is too big for a chord sheet.'); return; }
      setBusy(true);
      try {
        const text = await pdfToText(await f.arrayBuffer());
        if (text.replace(/\s/g, '').length < 20) { setError('No text found in that PDF (it may be a scan or a photo). Copy the sheet and paste it instead.'); return; }
        setPaste(text); doImport(text);
      } catch (e) { setError(`Could not read that PDF (${e instanceof Error ? e.message : String(e)}). Copy the sheet and paste it instead.`); }
      finally { setBusy(false); }
      return;
    }
    if (f.size > 200_000) { setError('That file is too big for a chord sheet.'); return; }
    const text = await f.text();
    if (/\u0000/.test(text.slice(0, 2000))) { setError('That is not a text file or a PDF. Save the sheet as text (.txt) or PDF, or copy and paste it.'); return; }
    setPaste(text); doImport(text);
  }

  async function findChords() {
    const q = (query || `${meta.title} ${meta.artist}`).trim();
    if (!q) { setError('Type the song’s title and artist to search.'); return; }
    setBusy(true); setError(''); setResults(null);
    try {
      if (!settings.linkImport) await update({ linkImport: true }); // pressing Find is the go-ahead to look online
      const r = await api.searchChords(q, query ? undefined : { title: meta.title, artist: meta.artist }); setResults(r); if (!r.length) setError(`Nothing found for “${q}”. Try other words, or use the Ultimate Guitar ↗ button in the Library and paste.`); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  async function importFrom(url: string, found?: { title: string; artist: string }) {
    setBusy(true); setError('');
    try {
      const text = await api.fetchLink(url); setPaste(text); doImport(text); setResults(null);
      // The page's sheet has no title line; take the title and artist from the search result.
      if (found) setMeta(m => ({ ...m, title: m.title || found.title, artist: m.artist || found.artist }));
    }
    catch (e) { setError(`${e instanceof Error ? e.message : e} — copy the sheet from the page and paste it instead.`); }
    finally { setBusy(false); }
  }

  async function fetchLink() {
    setBusy(true); setError('');
    try { if (!settings.linkImport) await update({ linkImport: true }); const text = await api.fetchLink(link.trim()); setPaste(text); doImport(text); }
    catch (e) { setError(`${e instanceof Error ? e.message : e} — copy the sheet from the page and paste it instead.`); }
    finally { setBusy(false); }
  }

  async function save() {
    setError('');
    if (!meta.title.trim()) { setError('Give the song a title (top of the page), then Save.'); titleRef.current?.focus(); titleRef.current?.scrollIntoView({ block: 'center' }); return; }
    setBusy(true);
    try {
      // The .cho carries the metadata as directives too (the .json is the source of truth).
      const saved = await api.saveSong({ ...meta, title: meta.title.trim(), artist: meta.artist.trim() }, writeSheet(sheet));
      // Other instruments go in their own file, so the main sheet (and its Ultimate Guitar text) never changes for them.
      await api.saveParts(saved.slug, parts);
      setMeta(saved); setSaved(snapshot(saved, cho, parts)); setMsg(`Saved “${saved.title}”.`);
      if (!slug) go({ name: 'edit', slug: saved.slug });
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }

  async function remove() {
    if (!slug || !confirm(`Delete “${meta.title}”? Its takes file stays in the takes folder.`)) return;
    await api.deleteSong(slug); go({ name: 'library' });
  }

  const rewrite = (f: (c: string) => string, note: string) => { applyRhythm(mapChords(sheet, f)); setMsg(note); };
  const moveCapo = (d: number) => {
    const capo = Math.max(0, Math.min(12, meta.capo + d));
    if (capo === meta.capo) return;
    // Same sounding key: capo up one fret → shapes down one semitone.
    rewrite(c => transposeChord(c, -(capo - meta.capo)), `Capo ${capo}: chord shapes moved so the song sounds in the same key.`);
    set('capo', capo);
  };

  const chords = barChordsUsed(sheet);
  const ugNow = useMemo(() => toUG(sheet, meta.timeSignature, { capo: meta.capo, tuning: meta.tuning }), [sheet, meta.timeSignature, meta.capo, meta.tuning]);
  // While you type in the Ultimate Guitar text it is yours; otherwise it follows the song.
  useEffect(() => { if (!ugFocused.current) setUgText(ugNow); }, [ugNow]);
  function applyUg(text: string) {
    if (text === ugNow) return;
    const r = fromUG(text, sheet, meta.timeSignature);
    setMeta(m => ({ ...m, ...(r.meta.capo !== undefined ? { capo: r.meta.capo } : {}), ...(r.meta.tuning ? { tuning: r.meta.tuning } : {}) }));
    applyRhythm(r.sheet);
  }
  const postingText = () => toUG(sheet, meta.timeSignature, { capo: meta.capo, tuning: meta.tuning, transpose: meta.transpose, simplify: meta.simplify, forPosting: true, forSubmission: true });
  const ugIssues = useMemo(() => (sheetTab === 'ug' ? ugWarnings(postingText()) : []), [sheetTab, sheet, meta.capo, meta.tuning, meta.transpose, meta.simplify, meta.timeSignature]);
  async function copyUg() {
    const text = postingText();
    try { if (isDesktop) await api.copyText(text); else await navigator.clipboard.writeText(text); }
    catch {
      // No clipboard access (e.g. Safari over home Wi-Fi): select a copy and use the browser's copy command.
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
    }
    setMsgUg('Copied. Paste it into Ultimate Guitar (or anywhere).');
    window.setTimeout(() => setMsgUg(''), 4000);
  }
  const ctx = shapeCtx(meta, sheet, settings.shapePrefs?.[meta.tuning], settings.myShapes?.[meta.tuning]);
  const shapeOfSection = (si: number) => (c: { name: string; shape?: string }) => {
    const name = displayChord(c.name, meta.transpose, meta.simplify);
    return shapeAt(name, ctx, name === c.name ? { occ: c.shape, section: sheet.sections[si] } : {});
  };
  const findBox = !canFind ? (
    <div className="find"><p className="muted small">Finding chords online is done on the Mac; the song comes here when it syncs. You can paste a sheet below.</p></div>
  ) : (
    <div className="find">
      <div className="row find-row">
        <input autoFocus={!slug} value={query} onChange={e => setQuery(e.target.value)} placeholder={`${meta.title} ${meta.artist}`.trim() || 'Song title and artist, e.g. Creep Radiohead'} aria-label="Search for chords" onKeyDown={e => e.key === 'Enter' && void findChords()} />
        <button className="primary" disabled={busy} onClick={() => void findChords()}>{busy && !results ? 'Searching…' : 'Find chords'}</button>
      </div>
      {results && results.length > 0 && (
        <ul className="results">
          {results.slice(0, 10).map(r => (
            <li key={r.url}>
              <span><strong>{r.title}</strong> · {r.artist} <span className="muted small">· {r.type} v{r.version} · ★ {r.rating || '–'} ({r.votes} votes)</span></span>
              <button className="small" disabled={busy} onClick={() => { void importFrom(r.url, r); setSearchOpen(false); }}>Import</button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">Searches Ultimate Guitar and fetches one song page when you press Import. Pick the version with the most votes, and check the sheet before saving.</p>
    </div>
  );
  const pasteBox = (
    <div className="paste-box">
      <p className="muted small">Copied from any chord site (chords above lyrics, [Verse] headers, tabs, Capo/Tuning lines) or ChordPro. It replaces the sheet.</p>
      <textarea className="mono" rows={7} value={paste} onChange={e => setPaste(e.target.value)} placeholder="Paste here…" aria-label="Paste a chord sheet" />
      <div className="row">
        <button className="primary" onClick={() => doImport(paste)}>Convert to ChordPro</button>
        <label className="button file-pick" data-tip="A chord sheet saved as a text file (.txt, .cho, .pro, .crd) or a PDF with text (not a scan)">Open file…
          <input type="file" hidden accept=".txt,.text,.cho,.chopro,.chordpro,.crd,.pro,.tab,.pdf,text/plain,application/pdf" aria-label="Open a chord sheet file" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openSheetFile(f); }} />
        </label>
        {canFind && <>
          <input value={link} onChange={e => setLink(e.target.value)} placeholder="…or one song’s page link" aria-label="Song page link" />
          <button disabled={busy || !link.trim()} onClick={() => void fetchLink()}>Fetch</button>
        </>}
      </div>
    </div>
  );

  return (
    <main className="page edit">
      <div className="sticky-head">
        <header className="topbar">
          <button onClick={() => void leave()}>← Library</button>
          <h1>{slug ? meta.title || 'Song' : meta.title || 'New song'}{autoBusy ? <span className="muted small"> · saving…</span> : dirty && <span className="muted small"> · not saved</span>}</h1>
          <div className="row">
            {(slug || cho.trim()) && <button onClick={() => void newSong()} data-tip="Start another new song">+ New song</button>}
            {slug && <button onClick={() => void openStage()}>▶ Stage</button>}
            <button className="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </header>
        {error && <p className="error" role="alert">{error}</p>}
        {msg && <p className="note" role="status">{msg}{slug && msg.startsWith('Saved') && <> <button className="small" onClick={() => void newSong()}>+ Add another new song</button></>}</p>}
      </div>

      {!slug && (
        <section className="panel find-first">
          {cho.trim() && !searchOpen
            ? <div className="row between"><span>✓ Sheet imported. Check the details and the sheet below, then Save.</span><span className="row"><button className="small" onClick={() => setSearchOpen(true)}>Search again</button><button className="small" onClick={() => void newSong()}>Start over</button></span></div>
            : <>
              <h2>Find the song</h2>
              {findBox}
              <details className="paste-instead"><summary>…or paste a chord sheet</summary>{pasteBox}</details>
            </>}
        </section>
      )}

      <section className="meta-grid">
        <label>Title<input ref={titleRef} value={meta.title} onChange={e => set('title', e.target.value)} /></label>
        <label>Artist<input value={meta.artist} onChange={e => set('artist', e.target.value)} /></label>
        <label>Key<input value={meta.key} onChange={e => set('key', e.target.value)} placeholder="e.g. Am" /></label>
        <label>Tuning
          <select value={TUNINGS.some(t => t[0] === meta.tuning) ? meta.tuning : 'custom'} onChange={e => e.target.value !== 'custom' && set('tuning', e.target.value)}>
            {TUNINGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}<option value="custom">Custom…</option>
          </select>
          <input value={meta.tuning} onChange={e => set('tuning', e.target.value)} aria-label="Tuning, low to high" />
        </label>
        <label>Capo
          <span className="stepper"><button onClick={() => set('capo', Math.max(0, meta.capo - 1))}>−</button><output>{meta.capo}</output><button onClick={() => set('capo', Math.min(12, meta.capo + 1))}>+</button></span>
          <span className="row small"><button className="small" onClick={() => moveCapo(-1)}>Capo −1, keep key</button><button className="small" onClick={() => moveCapo(1)}>Capo +1, keep key</button></span>
        </label>
        <label>Transpose (display)
          <span className="stepper"><button onClick={() => set('transpose', meta.transpose - 1)} aria-label="Transpose down">−</button><output>{meta.transpose > 0 ? '+' : ''}{meta.transpose}</output><button onClick={() => set('transpose', meta.transpose + 1)} aria-label="Transpose up">+</button></span>
          <span className="row small">
            <button className="small" disabled={!meta.transpose} onClick={() => { rewrite(c => transposeChord(c, meta.transpose), `Chords in the sheet moved ${meta.transpose > 0 ? 'up' : 'down'} ${Math.abs(meta.transpose)}.`); set('transpose', 0); }}>Write into sheet</button>
            <button className="small" disabled={!meta.transpose} onClick={() => set('transpose', 0)}>Reset</button>
          </span>
        </label>
        <label className="check"><input type="checkbox" checked={meta.simplify} onChange={e => set('simplify', e.target.checked)} /><span>Simplify chords (Fm9 → Fm)</span>
          <button className="small" onClick={() => rewrite(simplifyChord, 'Chords in the sheet simplified.')}>Simplify the sheet itself</button>
        </label>
        <label className="check"><input type="checkbox" checked={meta.chordsAreShapes} onChange={e => set('chordsAreShapes', e.target.checked)} /><span>Chord names are the shapes I play (detuned songs)</span></label>
        <label>BPM<input type="number" min={30} max={240} value={meta.bpm} onChange={e => set('bpm', Number(e.target.value) || 80)} /></label>
        <label>Time<select value={meta.timeSignature} onChange={e => set('timeSignature', e.target.value as SongMeta['timeSignature'])}>{TIME_SIGNATURES.map(t => <option key={t}>{t}</option>)}</select></label>
        <label>Status<select value={meta.status} onChange={e => set('status', e.target.value as SongMeta['status'])}>{STATUSES.map(t => <option key={t}>{t}</option>)}</select></label>
        {SHOW_LANGUAGE && <label>Language<select value={meta.language} onChange={e => set('language', e.target.value as SongMeta['language'])}>{LANGUAGES.map(t => <option key={t}>{t}</option>)}</select></label>}
        <label>Recording spot<input list="spots" value={meta.spot} onChange={e => set('spot', e.target.value)} /><datalist id="spots">{SPOTS.map(s => <option key={s} value={s} />)}</datalist></label>
        <label className="wide">Notes<textarea rows={2} value={meta.notes} onChange={e => set('notes', e.target.value)} /></label>
      </section>

      {slug && (
        <details className="panel import">
          <summary>Replace the sheet: search or paste</summary>
          {findBox}
          {pasteBox}
        </details>
      )}

      <section className="split">
        <div>
          <div className="row between">
            <h3>Sheet</h3>
            <div className="chips" role="tablist" aria-label="Sheet format">
              <button role="tab" aria-selected={sheetTab === 'bars'} className={`chip ${sheetTab === 'bars' ? 'on' : ''}`} onClick={() => setSheetTab('bars')}>Bar notation</button>
              <button role="tab" aria-selected={sheetTab === 'ug'} className={`chip ${sheetTab === 'ug' ? 'on' : ''}`} onClick={() => setSheetTab('ug')}>Ultimate Guitar</button>
              <button role="tab" aria-selected={sheetTab === 'guitar2'} className={`chip ${sheetTab === 'guitar2' ? 'on' : ''}`} onClick={() => setSheetTab('guitar2')} data-tip="A second guitar: own capo, shapes and riffs, kept apart from the main sheet">Guitar 2{parts.guitar2 ? '' : ' +'}</button>
              <button role="tab" aria-selected={sheetTab === 'bass'} className={`chip ${sheetTab === 'bass' ? 'on' : ''}`} onClick={() => setSheetTab('bass')} data-tip="A bass: the root of each chord and where it is on the neck, a riff per part">Bass{parts.bass ? '' : ' +'}</button>
              <button role="tab" aria-selected={sheetTab === 'keys'} className={`chip ${sheetTab === 'keys' ? 'on' : ''}`} onClick={() => setSheetTab('keys')} data-tip="Keys: each chord on a keyboard, a note or riff per part">Keys{parts.keys ? '' : ' +'}</button>
              <button role="tab" aria-selected={sheetTab === 'drums'} className={`chip ${sheetTab === 'drums' ? 'on' : ''}`} onClick={() => setSheetTab('drums')} data-tip="Drums: a groove grid for the song and for parts that play differently">Drums{parts.drums ? '' : ' +'}</button>
            </div>
          </div>
          {sheetTab === 'drums' ? (
            <DrumsEditor part={parts.drums} sheet={sheet} bpb={bpb} ts={meta.timeSignature}
              onChange={d => setParts(p => { const n = { ...p }; if (d) n.drums = d; else delete n.drums; return n; })} />
          ) : sheetTab === 'keys' ? (
            <KeysEditor part={parts.keys} sheet={sheet} main={{ capo: meta.capo, tuning: meta.tuning, transpose: meta.transpose, simplify: meta.simplify }}
              onChange={k => setParts(p => { const n = { ...p }; if (k) n.keys = k; else delete n.keys; return n; })} />
          ) : sheetTab === 'bass' ? (
            <BassEditor part={parts.bass} sheet={sheet} main={{ capo: meta.capo, tuning: meta.tuning, transpose: meta.transpose, simplify: meta.simplify }}
              onChange={b => setParts(p => { const n = { ...p }; if (b) n.bass = b; else delete n.bass; return n; })} />
          ) : sheetTab === 'guitar2' ? (
            <PartEditor part={parts.guitar2} sheet={sheet} main={{ capo: meta.capo, tuning: meta.tuning, transpose: meta.transpose, simplify: meta.simplify }}
              tunings={TUNINGS} prefs={parts.guitar2 ? settings.shapePrefs?.[parts.guitar2.tuning] : undefined}
              onChange={g => setParts(p => { const n = { ...p }; if (g) n.guitar2 = g; else delete n.guitar2; return n; })} />
          ) : sheetTab === 'bars' ? <>
            <textarea className="mono cho" value={cho} onChange={e => setCho(e.target.value)} spellCheck={false} aria-label="ChordPro sheet" />
            <p className="muted small">Saved as songs/{meta.slug || '…'}.cho · <code>|</code> bar line · <code>[D@3]</code> chord on beat 3 · <code>-</code> rest · <code>(2)</code> 2-beat bar · text before the first <code>|</code> = pickup · <code>x2</code> repeat row · <code>~</code> word carries on over the bar line</p>
          </> : <>
            <textarea ref={ugRef} className="mono cho" value={ugText} spellCheck={false} aria-label="Ultimate Guitar sheet"
              onFocus={() => { ugFocused.current = true; }}
              onBlur={() => { ugFocused.current = false; window.clearTimeout(ugTimer.current); applyUg(ugText); }}
              onChange={e => { const v = e.target.value; setUgText(v); window.clearTimeout(ugTimer.current); ugTimer.current = window.setTimeout(() => applyUg(v), 400); }} />
            <div className="row">
              <button className="primary small" onClick={() => void copyUg()}>Copy for Ultimate Guitar</button>
              <button className="small" onClick={() => download(`${meta.title || 'song'}${meta.artist ? ` - ${meta.artist}` : ''} (Ultimate Guitar).txt`, postingText(), 'text/plain')} data-tip="Repeats written out, parts numbered, notes in brackets">⤓ Export for Ultimate Guitar (.txt)</button>
              {msgUg && <span className="note small" role="status">{msgUg}</span>}
            </div>
            {ugIssues.length > 0 && <ul className="ug-issues small" aria-label="Ultimate Guitar check">{ugIssues.map(w => <li key={w}>⚠ {w}</li>)}</ul>}
            <p className="muted small">To submit: Ultimate Guitar → My tabs → Contributions → Submit tab (or Publish tab → Save as Personal). Paste the text and fill in: Artist <strong>{meta.artist || '—'}</strong> · Song <strong>{meta.title || '—'}</strong> · Part <strong>Whole song</strong> · Type <strong>Chords</strong>{meta.tuning && meta.tuning !== 'E A D G B E' ? <> · Tuning <strong>{meta.tuning}</strong></> : null}{meta.capo ? <> · Capo <strong>{meta.capo}</strong></> : null} · {meta.bpm} BPM, {meta.timeSignature} for the strumming pattern.</p>
            <p className="muted small">Chords over lyrics, the way Ultimate Guitar shows a sheet. Edit it here: the preview and the bar notation follow, and the bars and beats of rows whose chords you keep stay as they are. {meta.transpose || meta.simplify ? <>Chords here are as written; <strong>Copy / Save apply your {meta.transpose ? `transpose ${meta.transpose > 0 ? '+' : ''}${meta.transpose}` : ''}{meta.transpose && meta.simplify ? ' and ' : ''}{meta.simplify ? 'simplify' : ''}</strong>.</> : null}</p>
          </>}
        </div>
        <div>
          <h3>Preview</h3>
          <div className="preview">
            {sheet.sections.map((s, si) => (
              <div key={si} className="preview-section">
                {s.name && <h4>{s.name}{s.repeat && s.repeat > 1 ? ` ×${s.repeat}` : ''}{s.play === false ? <span className="not-played">not played</span> : null}</h4>}
                {s.rows.map((r, ri) => (
                  <div key={r.id} className={`preview-row ${(rhythmAt?.s === si && rhythmAt.r === ri) || (rowAt?.s === si && rowAt.r === ri) ? 'editing' : ''}`}>
                    {r.notesBefore?.map((n, k) => <div key={k} className="sheet-comment">{n}</div>)}
                    <BarRow shapeOf={shapeOfSection(si)} barres={settings.barreMarks !== false} row={r} bpb={bpb} transpose={meta.transpose} simplify={meta.simplify} showChords skipped={!isPlayed(r, s) || isBeforeStart(sheet, si, ri)} editBar={wordAt && wordAt.s === si && wordAt.r === ri ? wordAt.click.bar : undefined} onStopClick={() => applyRhythm(setRowStop(sheet, { s: si, r: ri }, false))} onStartClick={() => applyRhythm(setRowStart(sheet, { s: si, r: ri }, false))} onWord={click => setWordAt({ s: si, r: ri, click })} />
                    <span className="row-tools">
                      <button className="small" onClick={() => { setRhythmAt(null); setRowAt(rowAt?.s === si && rowAt.r === ri ? null : { s: si, r: ri }); }} aria-label={`Edit row ${ri + 1}`} data-panel-toggle data-tip="Edit row: words, chords, add a row">✎</button>
                      <button className="small" onClick={() => { setRowAt(null); setRhythmAt(rhythmAt?.s === si && rhythmAt.r === ri ? null : { s: si, r: ri }); }} aria-expanded={rhythmAt?.s === si && rhythmAt.r === ri} data-panel-toggle data-tip="Rhythm: bars and beats">Rhythm</button>
                    </span>
                  </div>
                ))}
              </div>
            ))}
            {!sheet.sections.length && <p className="muted">Paste a sheet above, or type ChordPro on the left: <code>[Am]Hello [G]world</code>.</p>}
          </div>
        </div>
      </section>

      {rowAt && sheet.sections[rowAt.s]?.rows[rowAt.r] && (
        <RowEditor sheet={sheet} at={rowAt} bpb={bpb} songChords={chords} transpose={meta.transpose} simplify={meta.simplify}
          onChange={(next, focus, typing) => { applyRhythm(next, typing ? `row ${rowAt.s}:${rowAt.r}` : undefined); if (focus) setRowAt(focus); }}
          onRhythm={() => { setRhythmAt(rowAt); setRowAt(null); }} onClose={() => setRowAt(null)}
          onUndo={undoRhythm} onRedo={redoRhythm} canUndo={hist.current.canUndo} canRedo={hist.current.canRedo} />
      )}
      {wordAt && (
        <WordMenu sheet={sheet} at={wordAt} click={wordAt.click} bpb={bpb} songChords={chords} transpose={meta.transpose} simplify={meta.simplify}
          onChange={applyRhythm} onRhythm={() => setRhythmAt({ s: wordAt.s, r: wordAt.r })} onClose={() => setWordAt(null)}
          shapes={{ ctx, capo: meta.capo, onPref: (name, key) => void update({ shapePrefs: setShapePref(settings.shapePrefs, meta.tuning, name, key) }) }}
          onEditRow={() => setRowAt({ s: wordAt.s, r: wordAt.r })}
          onUndo={undoRhythm} onRedo={redoRhythm} canUndo={hist.current.canUndo} canRedo={hist.current.canRedo} />
      )}
      <ChordHover ctx={ctx} capo={meta.capo} shapes={!meta.transpose && !meta.simplify ? spotShapeStepper(sheet, ctx, applyRhythm) : undefined} shapesOff={shapesOffReason(meta)} />

      {rhythmAt && sheet.sections[rhythmAt.s]?.rows[rhythmAt.r] && (
        <RhythmEditor sheet={sheet} at={rhythmAt} bpb={bpb} transpose={meta.transpose} simplify={meta.simplify}
          onChange={applyRhythm} onUndo={undoRhythm} onRedo={redoRhythm} canUndo={hist.current.canUndo} canRedo={hist.current.canRedo} onClose={() => setRhythmAt(null)} />
      )}

      {chords.length > 0 && (
        <section className="panel">
          <h3>Chords in this song <span className="muted small">(shapes for {meta.tuning}{meta.capo ? `, relative to capo ${meta.capo}` : ''})</span></h3>
          <SongChords chords={chords} meta={meta} sheet={sheet} ctx={ctx} onChange={applyRhythm} />
          <p className="muted small">◀ ▶ under a chord picks another shape; your choice is saved with the song (as <code>{'{define: …}'}</code>) and used on the stage and the iPad. Or type a line like <code>{'{define: F9 base-fret 1 frets 1 x 3 2 1 3}'}</code> in the sheet.</p>
        </section>
      )}

      {slug && <p><button className="danger" onClick={() => void remove()}>Delete song</button></p>}
    </main>
  );
}
