// Card pictures: album artwork (Apple iTunes Search) and artist / song photos (Wikipedia, freely licensed),
// looked up from the song's title and artist. The chosen picture is downloaded once into <data>/art/ and shown
// faintly behind the song's card. Nothing but the title and artist is sent.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtCandidate, ArtChoice } from '../shared/model';

const UA = 'AMZSongbook/1.0 (personal songbook app)';
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/** Album covers of recordings of this song by this artist (best match first; remixes, covers and karaoke last). */
async function itunes(title: string, artist: string): Promise<ArtCandidate[]> {
  const d = await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ term: `${title} ${artist}`, entity: 'song', limit: '25' })}`);
  const t = norm(title); const a = norm(artist);
  const scored = (d.results ?? []).filter((r: any) => r.artworkUrl100).map((r: any) => {
    const tn = norm(r.trackName ?? ''); const an = norm(r.artistName ?? ''); const cn = norm(r.collectionName ?? '');
    let score = 0;
    if (a && an === a) score += 10; else if (a && an.includes(a)) score += 5; else score -= 10;
    if (tn === t) score += 6; else if (tn.startsWith(t)) score += 3;
    if (/remix|rmx|karaoke|cover|tribute|instrumental|live/.test(`${tn} ${cn}`)) score -= 6;
    if (/single|ep$/.test(cn)) score -= 1;
    return { score, c: { source: 'album', url: String(r.artworkUrl100).replace(/100x100bb/, '600x600bb'), credit: `${r.collectionName} · ${r.artistName} (Apple Music artwork)` } as ArtCandidate };
  }).filter((x: { score: number }) => x.score > 0).sort((x: { score: number }, y: { score: number }) => y.score - x.score);
  const seen = new Set<string>();
  return scored.map((x: { c: ArtCandidate }) => x.c).filter((c: ArtCandidate) => (seen.has(c.credit) ? false : (seen.add(c.credit), true))).slice(0, 4);
}

/** The lead picture of a Wikipedia article (free licence), if it has one. */
async function wikiImage(page: string, what: ArtCandidate['source']): Promise<ArtCandidate | null> {
  try {
    const d = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(page.replace(/ /g, '_'))}`);
    const src = d.originalimage?.source ?? d.thumbnail?.source;
    if (!src || d.type === 'disambiguation') return null;
    const url = d.thumbnail?.source ? String(d.thumbnail.source).replace(/\/\d+px-/, '/800px-') : src;
    return { source: what, url, credit: `${d.title} · Wikipedia / Wikimedia Commons` };
  } catch { return null; }
}

export async function findArtwork(title: string, artist: string): Promise<ArtCandidate[]> {
  const out: ArtCandidate[] = [];
  const [albums, song, songByArtist, band] = await Promise.all([
    itunes(title, artist).catch(() => [] as ArtCandidate[]),
    wikiImage(`${title} (song)`, 'song'),
    artist ? wikiImage(`${title} (${artist} song)`, 'song') : Promise.resolve(null),
    artist ? wikiImage(artist, 'artist') : Promise.resolve(null),
  ]);
  out.push(...albums);
  for (const c of [songByArtist, song, band]) if (c && !out.some(o => o.url === c.url)) out.push(c);
  return out;
}

const artDir = (dataDir: string) => join(dataDir, 'art');
const safe = (slug: string) => { if (!/^[\p{L}\p{N}-]+$/u.test(slug)) throw new Error('bad slug'); return slug; };

export function readChoice(dataDir: string, slug: string): ArtChoice | null {
  const p = join(artDir(dataDir), `${safe(slug)}.json`);
  try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; } catch { return null; }
}

/** Download the picture and remember the choice; null = "no picture" (and don't look again). */
export async function chooseArtwork(dataDir: string, slug: string, c: ArtCandidate | null, index = 0, of = 0): Promise<ArtChoice> {
  mkdirSync(artDir(dataDir), { recursive: true });
  const img = join(artDir(dataDir), `${safe(slug)}.img`);
  let choice: ArtChoice;
  if (!c) { rmSync(img, { force: true }); choice = { none: true }; }
  else {
    if (!/^https:\/\/([a-z0-9-]+\.)*(mzstatic\.com|wikimedia\.org|wikipedia\.org)\//.test(c.url)) throw new Error('Pictures come from Apple artwork or Wikimedia only.');
    const r = await fetch(c.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    const type = r.headers.get('content-type') ?? '';
    if (!r.ok || !/^image\/(jpeg|png|webp)/.test(type)) throw new Error('That picture could not be downloaded.');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 6_000_000) throw new Error('That picture is too large.');
    writeFileSync(img, buf);
    choice = { ...c, type, index, of };
  }
  writeFileSync(join(artDir(dataDir), `${slug}.json`), JSON.stringify(choice, null, 2) + '\n');
  return choice;
}

/** The saved picture as a data URL (small enough for the cards; works over Wi-Fi on the iPad too). */
export function artworkData(dataDir: string, slug: string): { url: string; credit: string; index: number; of: number } | null {
  const ch = readChoice(dataDir, slug);
  const img = join(artDir(dataDir), `${safe(slug)}.img`);
  if (!ch || ch.none || !existsSync(img)) return null;
  return { url: `data:${ch.type ?? 'image/jpeg'};base64,${readFileSync(img).toString('base64')}`, credit: ch.credit ?? '', index: ch.index ?? 0, of: ch.of ?? 0 };
}

export function forgetArtwork(dataDir: string, slug: string) {
  for (const ext of ['img', 'json']) rmSync(join(artDir(dataDir), `${safe(slug)}.${ext}`), { force: true });
}
