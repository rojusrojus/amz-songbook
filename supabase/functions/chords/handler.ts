// Find chords from the web app (iPad, iPhone): any signed-in account (accounts are by invite only). A browser can't read Ultimate Guitar pages itself,
// so this function does what the Mac app does: one search, or one song page, per request.
// Pure logic with its services passed in, so it is tested in Vitest (test/chordsFn.test.ts) without Deno or the network.

export interface Found { title: string; artist: string; type: string; version: number; rating: number; votes: number; url: string }
export interface Services {
  /** The caller, from their access token; null if the token is not valid. */
  caller(token: string): Promise<{ id: string } | null>;
  search(query: string, want?: { title: string; artist: string }): Promise<Found[]>;
  sheet(url: string): Promise<string>;
}
export interface Reply { status: number; body: unknown }

/** Only Ultimate Guitar song pages: the function is not a general web fetcher. */
export function isSongPage(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'https:' && (u.hostname === 'tabs.ultimate-guitar.com' || u.hostname === 'www.ultimate-guitar.com') && u.pathname.startsWith('/tab/'); }
  catch { return false; }
}

export async function handle(token: string | null, body: unknown, svc: Services): Promise<Reply> {
  const me = token ? await svc.caller(token) : null;
  if (!me) return { status: 401, body: { error: 'Sign in first.' } };
  const b = (body ?? {}) as { action?: string; query?: unknown; want?: { title?: unknown; artist?: unknown }; url?: unknown };

  if (b.action === 'search') {
    const query = String(b.query ?? '').trim().slice(0, 120);
    if (!query) return { status: 400, body: { error: 'Type the song’s title and artist to search.' } };
    const want = b.want && typeof b.want.title === 'string' ? { title: b.want.title.slice(0, 200), artist: String(b.want.artist ?? '').slice(0, 200) } : undefined;
    return { status: 200, body: { results: await svc.search(query, want) } };
  }

  if (b.action === 'sheet') {
    const url = String(b.url ?? '');
    if (!isSongPage(url)) return { status: 400, body: { error: 'Only Ultimate Guitar song pages can be fetched here. Paste the sheet instead.' } };
    return { status: 200, body: { sheet: await svc.sheet(url) } };
  }

  return { status: 400, body: { error: 'Unknown action.' } };
}
