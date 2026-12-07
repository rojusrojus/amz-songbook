import { useEffect, useState } from 'react';
import type { ArtCandidate } from '../../shared/model';
import { api, isCloud } from '../api';
import { subscribe } from '../sync';

type Art = { url: string; credit: string; index: number; of: number } | null;

// Look-ups run one at a time so a full library doesn't hit the services all at once.
let chain: Promise<unknown> = Promise.resolve();
const queued = <T,>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => undefined); return p; };
const found = new Map<string, ArtCandidate[]>();

/**
 * The faint picture behind a song's card (album artwork or an artist / song photo) and its small controls:
 * ◀ ▶ other pictures, ✕ none. The first time a card is shown, a picture is looked up and chosen automatically.
 */
export function useSongArt(slug: string, online: boolean) {
  const [art, setArt] = useState<Art>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let alive = true;
    void api.getArtwork(slug).then(async a => {
      if (!alive) return;
      if (a && 'url' in a) { setArt(a); return; }
      if (a && 'none' in a) return; // you chose no picture
      if (!online || isCloud) return; // the web app shows pictures chosen on the Mac only
      const list = await queued(() => api.findArtwork(slug)).catch(() => [] as ArtCandidate[]);
      found.set(slug, list);
      if (!alive || !list.length) return;
      await queued(() => api.chooseArtwork(slug, list[0], 0, list.length)).catch(() => undefined);
      const b = await api.getArtwork(slug);
      if (alive && b && 'url' in b) setArt(b);
    });
    const off = subscribe(e => {
      if (e.type === 'changed' && e.what === 'art' && e.slug === slug) void api.getArtwork(slug).then(b => { if (alive) setArt(b && 'url' in b ? b : null); });
    });
    return () => { alive = false; off(); };
  }, [slug, online]);

  async function step(d: number) {
    setBusy(true); setMsg('');
    try {
      const list = found.get(slug) ?? await api.findArtwork(slug);
      found.set(slug, list);
      if (!list.length) { setMsg('No pictures found'); return; }
      const i = (((art?.index ?? -1) + d) % list.length + list.length) % list.length;
      await api.chooseArtwork(slug, list[i], i, list.length);
      const b = await api.getArtwork(slug);
      setArt(b && 'url' in b ? b : null);
    } catch (e) { setMsg(e instanceof Error ? e.message.replace(/^Error invoking remote method 'api': Error: /, '') : String(e)); }
    finally { setBusy(false); }
  }
  async function none() { await api.chooseArtwork(slug, null); setArt(null); }
  /** Look the song up again (new matches, e.g. after fixing the title or artist) and take the best one. */
  async function reload() {
    setBusy(true); setMsg('');
    try {
      const list = await api.findArtwork(slug); found.set(slug, list);
      if (!list.length) { setMsg('No pictures found'); return; }
      await api.chooseArtwork(slug, list[0], 0, list.length);
      const b = await api.getArtwork(slug); setArt(b && 'url' in b ? b : null);
    } catch (e) { setMsg(e instanceof Error ? e.message.replace(/^Error invoking remote method 'api': Error: /, '') : String(e)); }
    finally { setBusy(false); }
  }
  return { art, busy, msg, step, none, reload };
}

export function ArtControls({ a, online }: { a: ReturnType<typeof useSongArt>; online: boolean }) {
  if (isCloud) return null; // the web app shows the picture chosen on the Mac; choosing one is done there
  if (!online && !a.art) return null;
  return (
    <span className="art-ctl" title={a.art?.credit || 'Picture for this card'}>
      {online && <button className="small" disabled={a.busy} onClick={() => void a.step(-1)} aria-label="Previous picture">◀</button>}
      <span className="art-count">{a.busy ? '…' : a.msg || (a.art ? `🖼 ${a.art.index + 1}/${a.art.of || '?'}` : '🖼')}</span>
      {online && <button className="small" disabled={a.busy} onClick={() => void a.step(1)} aria-label="Next picture">▶</button>}
      {online && <button className="small" disabled={a.busy} onClick={() => void a.reload()} aria-label="Reload picture" title="Look for pictures again">⟳</button>}
      {a.art && <button className="small" onClick={() => void a.none()} aria-label="No picture" title="No picture on this card">✕</button>}
    </span>
  );
}
