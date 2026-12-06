// AMZ covers: the owner's own YouTube cover videos, shared with every account (links only). Used by the web app and
// the Mac app (same account); matching a song to its cover is by title and artist.
import type { SupabaseClient } from '@supabase/supabase-js';

export interface Cover { id: string; title: string; artist: string; youtubeId: string; releasedOn: string | null; /** When it goes public (ISO); null = public now. Before that only the owner sees it. */ publishAt?: string | null }
export interface NewCover { url: string; title: string; artist: string; releasedOn?: string | null; publishAt?: string | null }

/** Not public yet (a scheduled video): shown only to the owner, as coming. */
export const isComing = (c: Cover, now = Date.now()) => !!c.publishAt && Date.parse(c.publishAt) > now;

export const coverUrl = (c: Pick<Cover, 'youtubeId'>) => `https://www.youtube.com/watch?v=${c.youtubeId}`;
export const coverThumb = (c: Pick<Cover, 'youtubeId'>) => `https://i.ytimg.com/vi/${c.youtubeId}/mqdefault.jpg`;

/** The video id from a YouTube link (watch, youtu.be, shorts, embed, live) or a bare id; null if none. */
export function youtubeIdOf(input: string): string | null {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  let u: URL; try { u = new URL(/^https?:\/\//.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/)?.[1] ?? null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/** Title or artist for matching: lower case, no accents, brackets or punctuation, "the" and "&"/"and" evened out. */
export function normName(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/&/g, ' and ').replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/^the /, '').trim();
}

/** The cover of this song, if there is one: same title, and the same artist (or one names the other, e.g. "feat."). */
export function coverFor(covers: Cover[], song: { title: string; artist: string }): Cover | null {
  const t = normName(song.title); const a = normName(song.artist);
  if (!t) return null;
  return covers.find(c => {
    if (normName(c.title) !== t) return false;
    const ca = normName(c.artist);
    return !ca || !a || ca === a || ca.includes(a) || a.includes(ca);
  }) ?? null;
}

type Row = { id: string; title: string; artist: string; youtube_id: string; released_on: string | null; publish_at: string | null };
const fromRow = (r: Row): Cover => ({ id: r.id, title: r.title, artist: r.artist, youtubeId: r.youtube_id, releasedOn: r.released_on, publishAt: r.publish_at });

/** Newest first (by release date, then when added). */
export async function fetchCovers(db: SupabaseClient): Promise<Cover[]> {
  const { data, error } = await db.from('covers').select('id,title,artist,youtube_id,released_on,publish_at')
    .order('released_on', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data as Row[]).map(fromRow);
}
export async function insertCover(db: SupabaseClient, c: NewCover): Promise<Cover> {
  const youtubeId = youtubeIdOf(c.url);
  if (!youtubeId) throw new Error('That is not a YouTube video link.');
  const title = c.title.trim(); if (!title) throw new Error('Give the song’s title.');
  const { data, error } = await db.from('covers').insert({ title, artist: c.artist.trim(), youtube_id: youtubeId, released_on: c.releasedOn || null, publish_at: c.publishAt || null })
    .select('id,title,artist,youtube_id,released_on,publish_at').single();
  if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'That video is already in the list.' : /row-level|policy|permission/i.test(error.message) ? 'Only the owner can add covers.' : error.message);
  return fromRow(data as Row);
}
export async function deleteCover(db: SupabaseClient, id: string): Promise<void> {
  const { error } = await db.from('covers').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
export async function amAdmin(db: SupabaseClient): Promise<boolean> {
  const { data } = await db.rpc('is_admin');
  return data === true;
}
