// Optional link import (off by default): fetch ONE page the user pasted and pull out the chord sheet.
// Chord sites have no public API and their terms may not allow automated fetching, so this is a manual,
// one-song-at-a-time helper. If it fails, the user pastes the sheet instead.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
const MARKS: Record<string, string> = { acute: '\u0301', grave: '\u0300', uml: '\u0308', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', ring: '\u030a', caron: '\u030c' };
export const decodeEntities = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  const accent = /^([a-zA-Z])(acute|grave|uml|circ|tilde|cedil|ring|caron)$/.exec(e);
  if (accent) return (accent[1] + MARKS[accent[2]]).normalize('NFC');
  return ENTITIES[e.toLowerCase()] ?? m;
});

function findContent(o: unknown, depth = 0): string | null {
  if (!o || typeof o !== 'object' || depth > 12) return null;
  const rec = o as Record<string, unknown>;
  const wiki = rec.wiki_tab as Record<string, unknown> | undefined;
  if (wiki && typeof wiki.content === 'string') return wiki.content;
  for (const v of Object.values(rec)) { const r = findContent(v, depth + 1); if (r) return r; }
  return null;
}

/** Extract sheet text from a page's HTML. */
export function extractSheet(html: string): string | null {
  const store = /class="js-store"[^>]*data-content="([^"]+)"/.exec(html);
  if (store) {
    try { const c = findContent(JSON.parse(decodeEntities(store[1]))); if (c) return c; } catch { /* fall through */ }
  }
  const pres = [...html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi)].map(m => decodeEntities(m[1].replace(/<[^>]+>/g, '')));
  const best = pres.sort((a, b) => b.length - a.length)[0];
  return best && best.trim().length > 40 ? best : null;
}

export interface ChordResult { title: string; artist: string; type: string; version: number; rating: number; votes: number; url: string }

/** Parse a chord-site search page into results (chords first, then by votes). */
export function parseSearch(html: string): ChordResult[] {
  const store = /class="js-store"[^>]*data-content="([^"]+)"/.exec(html);
  if (!store) return [];
  let results: Record<string, unknown>[] = [];
  try { results = JSON.parse(decodeEntities(store[1]))?.store?.page?.data?.results ?? []; } catch { return []; }
  return results
    .filter(r => (r.type === 'Chords' || r.type === 'Tabs') && typeof r.tab_url === 'string' && /^https:\/\/tabs\.ultimate-guitar\.com\//.test(r.tab_url as string))
    .map(r => ({
      title: decodeEntities(String(r.song_name ?? '')), artist: decodeEntities(String(r.artist_name ?? '')), type: String(r.type),
      version: Number(r.version) || 1, rating: Math.round((Number(r.rating) || 0) * 10) / 10, votes: Number(r.votes) || 0, url: String(r.tab_url),
    }))
    .sort((a, b) => Number(b.type === 'Chords') - Number(a.type === 'Chords') || b.votes - a.votes);
}

/** One search, started by the user, for one song. */
export async function searchChords(query: string, want?: { title: string; artist: string }): Promise<ChordResult[]> {
  const fold = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9а-яё ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const q = fold(query).slice(0, 120);
  if (!q) return [];
  const res = await fetch(`https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}`, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) AMZ-Songbook/1.0', accept: 'text/html' }, signal: AbortSignal.timeout(15000),
  });
  // The site answers 404 when nothing matches: that is an empty result, not an error.
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`The search answered ${res.status}. Use the Ultimate Guitar ↗ button and paste instead.`);
  const found = parseSearch(await res.text());
  if (!want) return found;
  // The song asked for first: same title, then the same artist; the site's own order otherwise.
  const score = (r: ChordResult) => (fold(r.title) === fold(want.title) ? 2 : 0) + (want.artist && fold(r.artist).includes(fold(want.artist)) ? 1 : 0);
  return found.map((r, i) => ({ r, i, s: score(r) })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.r);
}

/** Only public web pages: never the Mac itself, the router or other devices on the home network. */
export function isPublicHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home')) return false;
  if (!h.includes('.') && !h.includes(':')) return false; // bare names resolve on the local network
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  if (h.includes(':')) return !(h === '::1' || h.startsWith('fe80') || h.startsWith('fc') || h.startsWith('fd') || h === '::' || h.startsWith('::ffff:'));
  return true;
}

export async function fetchSheet(url: string): Promise<string> {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links.');
  if (!isPublicHost(u.hostname)) throw new Error('Only public web pages can be imported.');
  // Follow redirects ourselves so a public page can't bounce the fetch into the home network.
  let res: Response; let at = u;
  for (let hop = 0; ; hop++) {
    res = await fetch(at, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) AMZ-Songbook/1.0', accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const loc = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !loc) break;
    if (hop >= 5) throw new Error('Too many redirects.');
    at = new URL(loc, at);
    if (!/^https?:$/.test(at.protocol) || !isPublicHost(at.hostname)) throw new Error('Only public web pages can be imported.');
  }
  if (!res.ok) throw new Error(`The page answered ${res.status}. Paste the sheet instead.`);
  const sheet = extractSheet(await res.text());
  if (!sheet) throw new Error('No chord sheet found on that page. Copy the sheet and paste it instead.');
  return sheet;
}
