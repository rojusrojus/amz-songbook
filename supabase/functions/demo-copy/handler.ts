// "Get the demo songs" (the owner's Google account only): copies the demo account's songbook (amz-demo@example.com,
// itself a mirror of the main account, see 20261212000000_account_mirror.sql) into the caller's account.
// A merge, nothing is removed: a song missing here is added; a song in both takes whichever version changed last;
// takes are merged by start time; playlists missing here are added (a playlist in both keeps this account's version).
// Card pictures come along (from the main account's storage, where the Mac puts them; the demo's otherwise).
// Pure logic with its services passed in, so it is tested in Vitest (test/demoCopyFn.test.ts) without Deno or the network.

/** Accounts that may use it (and see the button: keep in step with DEMO_COPY_ACCOUNTS in src/shared/demoCopy.ts). */
export const ALLOWED = ['vaidasmakselis@gmail.com'];
export const DEMO = 'amz-demo@example.com';
export const MAIN = 'vaidas@makselis.ca';

export interface Song { slug: string; meta: unknown; cho: string; parts: unknown; deleted: boolean; art: { none?: boolean } | null; updated_at: string }
export interface Takes { slug: string; takes: { start: string }[]; deleted: boolean; updated_at: string }
export interface Playlists { list: { id: string }[]; updated_at: string }
export interface Services {
  /** The caller, from their access token; null if the token is not valid. */
  caller(token: string): Promise<{ id: string; email: string } | null>;
  userId(email: string): Promise<string | null>;
  songs(user: string): Promise<Song[]>;
  takes(user: string): Promise<Takes[]>;
  playlists(user: string): Promise<Playlists | null>;
  saveSongs(user: string, rows: Omit<Song, 'updated_at'>[]): Promise<void>;
  saveTakes(user: string, rows: Omit<Takes, 'updated_at'>[]): Promise<void>;
  savePlaylists(user: string, list: Playlists['list']): Promise<void>;
  /** Copy a card picture between accounts; false when the source has none. */
  copyArt(fromUser: string, toUser: string, slug: string): Promise<boolean>;
}
export interface Reply { status: number; body: unknown }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function handle(token: string | null, svc: Services): Promise<Reply> {
  const me = token ? await svc.caller(token) : null;
  if (!me) return { status: 401, body: { error: 'Sign in first.' } };
  if (!ALLOWED.includes(me.email.toLowerCase())) return { status: 403, body: { error: 'This is for the owner\'s account only.' } };
  const demo = await svc.userId(DEMO);
  if (!demo) return { status: 404, body: { error: 'The demo account was not found.' } };
  if (demo === me.id) return { status: 400, body: { error: 'This is the demo account itself.' } };
  const main = await svc.userId(MAIN);

  // Songs
  const mine = new Map((await svc.songs(me.id)).map(s => [s.slug, s]));
  const songs: Omit<Song, 'updated_at'>[] = []; let added = 0; let updated = 0; let kept = 0;
  const art: string[] = [];
  for (const d of await svc.songs(demo)) {
    if (d.deleted) continue; // a song removed in the demo stays here if this account has it
    const m = mine.get(d.slug);
    const row = { slug: d.slug, meta: d.meta, cho: d.cho, parts: d.parts, deleted: false, art: d.art };
    if (!m || m.deleted) { songs.push(row); added++; }
    else if (same([m.meta, m.cho, m.parts, m.art], [d.meta, d.cho, d.parts, d.art])) continue;
    else if (d.updated_at > m.updated_at) { songs.push(row); updated++; }
    else { kept++; continue; }
    if (d.art && !d.art.none && !same(m?.art ?? null, d.art)) art.push(d.slug);
  }

  // Takes: merged by start time.
  const myTakes = new Map((await svc.takes(me.id)).map(t => [t.slug, t]));
  const takes: Omit<Takes, 'updated_at'>[] = [];
  for (const d of await svc.takes(demo)) {
    if (d.deleted || !d.takes.length) continue;
    const m = myTakes.get(d.slug);
    const byStart = new Map((m && !m.deleted ? m.takes : []).map(t => [t.start, t]));
    const before = byStart.size;
    for (const t of d.takes) if (!byStart.has(t.start)) byStart.set(t.start, t);
    if (byStart.size === before && m && !m.deleted) continue;
    takes.push({ slug: d.slug, deleted: false, takes: [...byStart.values()].sort((a, b) => a.start.localeCompare(b.start)) });
  }

  // Playlists: the ones missing here are added.
  const myLists = (await svc.playlists(me.id))?.list ?? [];
  const have = new Set(myLists.map(p => p.id));
  const newLists = ((await svc.playlists(demo))?.list ?? []).filter(p => !have.has(p.id));

  if (songs.length) await svc.saveSongs(me.id, songs);
  if (takes.length) await svc.saveTakes(me.id, takes);
  if (newLists.length) await svc.savePlaylists(me.id, [...myLists, ...newLists]);
  let pictures = 0;
  for (const slug of art) {
    if ((main && await svc.copyArt(main, me.id, slug)) || await svc.copyArt(demo, me.id, slug)) pictures++;
  }
  return { status: 200, body: { added, updated, kept, takes: takes.length, playlists: newLists.length, pictures } };
}
