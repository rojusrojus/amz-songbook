// Optional link import (off by default): fetch ONE page the user pasted and pull out the chord sheet.
// Chord sites have no public API and their terms may not allow automated fetching, so this is a manual,
// one-song-at-a-time helper. If it fails, the user pastes the sheet instead.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
export const decodeEntities = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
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

export async function fetchSheet(url: string): Promise<string> {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links.');
  const res = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) AMZ-Songbook/1.0', accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`The page answered ${res.status}. Paste the sheet instead.`);
  const sheet = extractSheet(await res.text());
  if (!sheet) throw new Error('No chord sheet found on that page. Copy the sheet and paste it instead.');
  return sheet;
}
