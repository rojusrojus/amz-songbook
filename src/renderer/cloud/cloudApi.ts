// The app's API on the web (iPad, iPhone): everything reads and writes this device's store, so it works with no
// internet; sync with the account runs in the background (after changes, on reconnect, when the app comes back).
import type { Api, UsageEvent } from '../../shared/api';
import { Syncer, type Kind, type Local, type SyncResult } from '../../shared/cloud/sync';
import { baseSettings, slugify, type Playlist, type Settings, type SongMeta, type SongSummary } from '../../shared/model';
import { hasParts, parseParts } from '../../shared/parts';
import type { SyncEvent } from '../../shared/sync';
import { bestTake, takesToCsv } from '../../shared/takes';
import { PlayChannel, serverNow } from '../../shared/cloud/play';
import type { PlayState } from '../../shared/sync';
import { IdbStore } from './idbStore';
import { amAdmin, deleteCover, fetchCovers, insertCover } from '../../shared/covers';
import { SupabaseRemote, supabase } from './client';
import type { DemoCopyResult } from '../../shared/demoCopy';

// ---- sign-in: invited people (email and password), or AMZ channel subscribers (Google) ----
const USER_KEY = 'amz-cloud-user';
/** Signed in on this device (kept while offline; only signing out ends it). */
export const signedIn = () => !!localStorage.getItem(USER_KEY);

const remember = (id: string, email?: string) => { localStorage.setItem(USER_KEY, id); if (email) localStorage.setItem('amz-cloud-email', email); };

/** Email and password (the iPad and iPhone app). */
export async function signInPassword(email: string, password: string) {
  const { data, error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
  if (error || !data.user) throw new Error(/invalid/i.test(error?.message ?? '') ? 'Wrong email or password.' : error?.message ?? 'Could not sign in.');
  remember(data.user.id, data.user.email);
  // Signed in with a password, so there is one: don't ask to create it (an account given a password another way).
  if (!data.user.user_metadata?.password_set) await supabase().auth.updateUser({ data: { password_set: true } }).catch(() => undefined);
}
/** A sign-in link by email (first time, in a browser on the Mac; or a forgotten password). */
export async function sendLink(email: string) {
  const { error } = await supabase().auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: location.origin } });
  if (error) throw new Error(/signups? not allowed|not found/i.test(error.message) ? 'That email has no account here.' : error.message);
}
/** Back from the emailed link: the session is in the address; keep it. */
export async function finishLink(): Promise<boolean> {
  if (!/access_token=|[?&]code=/.test(location.href)) return false;
  const { data } = await supabase().auth.getSession();
  history.replaceState(null, '', location.pathname);
  if (!data.session) return false;
  remember(data.session.user.id, data.session.user.email);
  return true;
}
/** Signed in by link but no password yet (first login): ask for one before going on. Google accounts need none. */
export async function needsPassword(): Promise<boolean> {
  const { data } = await supabase().auth.getSession();
  const u = data.session?.user;
  return !!u && !u.user_metadata?.password_set && !u.user_metadata?.via_google && !(u.app_metadata?.providers as string[] | undefined ?? [u.app_metadata?.provider]).includes('google');
}

// ---- AMZ subscribers: sign in with Google, then the "subscriber" function checks the subscription ----
export const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
const MEMBER_KEY = 'amz-member-until'; // 'always', or the time (ms) a subscriber check runs out; kept for offline use
// Google sign-in runs on this page (Google Identity Services): Google never sends people back through the Supabase
// address, which lets the app pass Google's verification. The "google-login" function turns the Google token into a
// songbook session; the token is then used once more to check the subscription (checkAccess).
export const GOOGLE_CLIENT_ID = '549064105244-9d5d30bkoqbegsf975em03dkm7igjkjh.apps.googleusercontent.com';
type TokenReply = { access_token?: string; error?: string; error_description?: string };
type Gis = { accounts: { oauth2: { initTokenClient(c: { client_id: string; scope: string; prompt?: string; callback: (r: TokenReply) => void; error_callback?: (e: { type?: string; message?: string }) => void }): { requestAccessToken(): void } } } };
const gis = () => (window as unknown as { google?: Gis }).google?.accounts?.oauth2 ? (window as unknown as { google: Gis }).google : null;
let gisLoading: Promise<void> | null = null;
/** Loads Google's sign-in script ahead of time, so the button can open Google's window straight away. */
export function loadGoogle(): Promise<void> {
  if (gis()) return Promise.resolve();
  return (gisLoading ??= new Promise<void>((ok, no) => {
    const el = document.createElement('script');
    el.src = 'https://accounts.google.com/gsi/client'; el.async = true;
    el.onload = () => ok();
    el.onerror = () => { gisLoading = null; el.remove(); no(new Error('Could not reach Google. Check the internet connection and try again.')); };
    document.head.appendChild(el);
  }));
}
/** Opens Google's window (straight away when the script is loaded, so the browser lets it open) and gets a token. */
function googleToken(): Promise<string> {
  const ask = (g: Gis) => new Promise<string>((ok, no) => {
    g.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID, scope: `openid email profile ${YOUTUBE_SCOPE}`, prompt: 'select_account consent',
      callback: r => (r.access_token ? ok(r.access_token) : no(new Error(r.error_description || r.error || 'Google sign-in failed.'))),
      error_callback: e => no(new Error(e.type === 'popup_closed' ? 'The Google window was closed before signing in. Click the button to try again.' : e.type === 'popup_failed_to_open' ? 'The browser blocked the Google window. Allow pop-ups for this site and try again.' : e.message || 'Google sign-in failed.')),
    }).requestAccessToken();
  });
  const g = gis();
  return g ? ask(g) : loadGoogle().then(() => ask(gis()!));
}
let freshGoogleToken: string | null = null; // used once by checkAccess, right after signing in
/** Sign in with Google. A new person gets an account only if they subscribe to the channel. */
export async function signInGoogle(onChecking?: () => void): Promise<{ ok: true } | { ok: false; reason: 'not-subscribed'; email: string }> {
  const token = await googleToken();
  onChecking?.();
  const r = await callFunction<{ ok: boolean; email: string; tokenHash?: string; reason?: 'not-subscribed' }>('google-login', { googleToken: token });
  if (!r.ok || !r.tokenHash) return { ok: false, reason: 'not-subscribed', email: r.email };
  const { data, error } = await supabase().auth.verifyOtp({ token_hash: r.tokenHash, type: 'magiclink' });
  if (error || !data.user) throw new Error(error?.message ?? 'Could not sign in.');
  remember(data.user.id, data.user.email);
  freshGoogleToken = token;
  return { ok: true };
}
/** AMZ · Acoustic Music Zone on YouTube. */
export const AMZ_CHANNEL_ID = 'UC6fjcHVORTWAQd_B2MMon8Q';
export const AMZ_CHANNEL_URL = 'https://www.youtube.com/@AcousticMusicZone';
/** Opens YouTube's "Subscribe?" prompt for our channel. */
export const AMZ_SUBSCRIBE_URL = `https://www.youtube.com/channel/${AMZ_CHANNEL_ID}?sub_confirmation=1`;
export type Access = { member: true } | { member: false; reason: 'not-subscribed' | 'needs-google' | 'no-permission' | 'offline'; email?: string; error?: string };
/** May this account use the songbook? Asks the account; right after a Google sign-in, also checks the subscription. */
export async function checkAccess(): Promise<Access> {
  const kept = localStorage.getItem(MEMBER_KEY);
  const keptOk = kept === 'always' || (!!kept && Number(kept) > Date.now());
  if (!navigator.onLine) return keptOk ? { member: true } : { member: false, reason: 'offline' };
  const db = supabase();
  const { data: s } = await db.auth.getSession();
  const { data: ok, error } = await db.rpc('is_member');
  if (error) return keptOk ? { member: true } : { member: false, reason: 'needs-google', error: error.message };
  const googleToken = freshGoogleToken ?? s.session?.provider_token;
  freshGoogleToken = null;
  if (ok === true && !googleToken) { if (!keptOk) localStorage.setItem(MEMBER_KEY, 'always'); return { member: true }; }
  const email = s.session?.user.email;
  if (!googleToken) return { member: false, reason: 'needs-google', email };
  // Just back from Google: check (or renew) the subscription for the next 30 days.
  let r: { member: boolean; via?: string; validUntil?: string | null };
  try { r = await callFunction('subscriber', { googleToken }); }
  catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    // The box "See your YouTube account" was left unticked on Google's screen.
    if (/YouTube subscriptions/.test(error)) return { member: false, reason: 'no-permission', email };
    return { member: false, reason: 'needs-google', email, error };
  }
  if (!r.member) { localStorage.removeItem(MEMBER_KEY); return { member: false, reason: 'not-subscribed', email }; }
  localStorage.setItem(MEMBER_KEY, r.validUntil ? String(Date.parse(r.validUntil)) : 'always');
  return { member: true };
}
/** A password for signing in on the iPad and iPhone. */
export async function setPassword(password: string) {
  const { error } = await supabase().auth.updateUser({ password, data: { password_set: true } });
  if (error) throw new Error(error.message);
}
export async function signOut() {
  await play?.close(); play = null;
  await supabase().auth.signOut().catch(() => undefined);
  await st().clear();
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(MEMBER_KEY);
}

// ---- sync status, and events for the screens ----
export interface CloudStatus { state: 'idle' | 'syncing' | 'offline' | 'error'; last: number | null; pending: number; error?: string }
let status: CloudStatus = { state: 'idle', last: Number(localStorage.getItem('amz-cloud-last')) || null, pending: 0 };
const statusListeners = new Set<(s: CloudStatus) => void>();
const eventListeners = new Set<(e: SyncEvent) => void>();
const setStatus = (p: Partial<CloudStatus>) => { status = { ...status, ...p }; for (const f of statusListeners) f(status); };
export const cloudStatus = () => status;
export function onCloudStatus(f: (s: CloudStatus) => void) { statusListeners.add(f); return () => { statusListeners.delete(f); }; }
export function onCloudEvent(f: (e: SyncEvent) => void) { eventListeners.add(f); return () => { eventListeners.delete(f); }; }
const emit = (e: SyncEvent) => { for (const f of eventListeners) f(e); };

let opened: IdbStore | null = null;
const st = () => (opened ??= new IdbStore()); // opened on first use (never in the desktop app)
let syncer: Syncer | null = null;
let timer = 0;

async function pendingCount() { let n = 0; for (const k of ['songs', 'takes', 'playlists', 'settings'] as Kind[]) n += (await st().all(k)).filter(r => r.dirty).length; return n; }

export async function syncNow(): Promise<SyncResult | null> {
  if (!signedIn()) return null;
  if (!navigator.onLine) { setStatus({ state: 'offline', pending: await pendingCount() }); return null; }
  syncer ??= new Syncer(st(), new SupabaseRemote(supabase()));
  setStatus({ state: 'syncing' });
  try {
    const r = await syncer.sync();
    const last = Date.now(); localStorage.setItem('amz-cloud-last', String(last));
    setStatus({ state: 'idle', last, pending: await pendingCount(), error: undefined });
    const songs = new Set<string>();
    for (const c of r.changed) {
      if (c.kind === 'songs') { songs.add(c.key); emit({ type: 'changed', what: 'song', slug: c.key }); emit({ type: 'changed', what: 'art', slug: c.key }); }
      else if (c.kind === 'playlists') emit({ type: 'changed', what: 'playlists' });
    }
    if (r.changed.length) emit({ type: 'changed', what: 'library' });
    return r;
  } catch (e) {
    const offline = !navigator.onLine || /fetch|network|load failed/i.test(String(e));
    setStatus({ state: offline ? 'offline' : 'error', pending: await pendingCount(), error: offline ? undefined : String(e instanceof Error ? e.message : e) });
    return null;
  }
}
const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void syncNow(), 800); };

// Lead/follow with the other devices (the Mac app too), over the account's live channel.
let play: PlayChannel | null = null;
function openPlay() {
  const uid = localStorage.getItem(USER_KEY);
  if (!uid || play) return;
  play = new PlayChannel(supabase(), uid, (state: PlayState) => emit({ type: 'play', state }));
  void play.open().catch(() => { play = null; });
}

let started = false;
export function startCloud() {
  if (started) return; started = true;
  openPlay();
  window.addEventListener('online', openPlay);
  window.addEventListener('online', () => void syncNow());
  window.addEventListener('offline', () => setStatus({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
  window.setInterval(() => { if (document.visibilityState === 'visible') void syncNow(); }, 60_000);
  void syncNow();
}

// ---- usage log (Settings: on unless turned off): control labels only, never lyrics, typed text or song names ----
const USAGE_KEY = 'amz-usage-pending';
async function sendUsage(batch: UsageEvent[]) {
  const rows = batch.map(e => ({ device: 'web', kind: e.kind, what: e.what.slice(0, 120), view: e.view?.slice(0, 40) ?? null, ms: e.ms === undefined ? null : Math.round(e.ms), at: e.t }));
  const kept = JSON.parse(localStorage.getItem(USAGE_KEY) ?? '[]') as typeof rows;
  const all = [...kept, ...rows].slice(-500); // offline: keep the newest 500 for later
  if (!signedIn() || !navigator.onLine) { localStorage.setItem(USAGE_KEY, JSON.stringify(all)); return; }
  const { error } = await supabase().from('events').insert(all);
  if (error) localStorage.setItem(USAGE_KEY, JSON.stringify(all)); else localStorage.removeItem(USAGE_KEY);
}

// ---- invites (the owner only; checked again by the server) ----
export async function isAdmin(): Promise<boolean> {
  if (!signedIn() || !navigator.onLine) return false;
  const { data } = await supabase().rpc('is_admin');
  return data === true;
}
export interface Invitee { id: string; email: string; invitedAt: string | null; lastSignIn: string | null; hasPassword: boolean }
async function invite<T>(body: Record<string, string>): Promise<T> { return callFunction<T>('invite', body); }
async function callFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  if (!navigator.onLine) throw new Error('No internet connection.');
  const { data, error } = await supabase().functions.invoke(name, { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const msg = ctx ? await ctx.json().then((j: { error?: string }) => j.error).catch(() => undefined) : undefined;
    throw new Error(msg ?? error.message);
  }
  return data as T;
}
export const listInvitees = () => invite<{ people: Invitee[] }>({ action: 'list' }).then(r => r.people);
export const inviteLink = (email: string) => invite<{ email: string; link: string }>({ action: 'invite', email });
export const removeInvitee = (id: string) => invite<{ removed: string }>({ action: 'remove', id });

// ---- "Get the demo songs" (the owner's Google account only; checked again by the server) ----
export async function copyDemoSongs(): Promise<DemoCopyResult> {
  const r = await callFunction<DemoCopyResult>('demo-copy', {});
  await syncNow(); // bring them to this device
  return r;
}

// ---- the API ----
async function write<K extends Kind>(kind: K, key: string, data: Local<K>['data']) {
  const cur = await st().get(kind, key);
  await st().put(kind, key, { data, base: cur?.base ?? null, dirty: true });
  setStatus({ pending: status.pending + 1 });
  soon();
}
const hasSheet = (cho: string) => /\S/.test(cho.replace(/^\s*\{[^}]*\}\s*$/gm, ''));
const DESKTOP = 'Only in the Mac app.';
const NOT_HERE = 'Finding chords and pictures online is done on the Mac; the song comes here when it syncs.';

async function readSettings(): Promise<Settings> {
  const rec = await st().get('settings', 'me');
  return { ...baseSettings(''), ...(rec?.data.data ?? {}), share: false };
}
async function songRec(slug: string) {
  const r = await st().get('songs', slug);
  if (!r || r.data.deleted) throw new Error('No such song');
  return r;
}

export const cloudApi: Api = {
  async listSongs() {
    const takes = new Map((await st().all('takes')).map(t => [t.data.slug, t.data.deleted ? [] : t.data.takes]));
    return (await st().all('songs')).filter(r => !r.data.deleted).map((r): SongSummary => {
      const t = takes.get(r.data.slug) ?? [];
      return { meta: r.data.meta, takes: t.length, best: bestTake(t), hasSheet: hasSheet(r.data.cho) };
    }).sort((a, b) => a.meta.title.localeCompare(b.meta.title));
  },
  async getSong(slug) { const r = await songRec(slug); return { meta: r.data.meta, cho: r.data.cho, parts: parseParts(JSON.stringify(r.data.parts ?? {})) }; },
  async saveSong(meta: SongMeta, cho) {
    let slug = meta.slug; let cur = slug ? await st().get('songs', slug) : undefined;
    if (!slug) { // a new song: a slug from its title, not used before on this device
      const taken = new Set((await st().all('songs')).map(r => r.data.slug));
      const base = slugify(`${meta.title} ${meta.artist}`); slug = base; let n = 2;
      while (taken.has(slug)) slug = `${base}-${n++}`;
      cur = undefined;
    }
    const saved = { ...meta, slug, updatedAt: new Date().toISOString() };
    await write('songs', slug, { slug, meta: saved, cho: cho ?? cur?.data.cho ?? '', parts: cur?.data.parts ?? {}, deleted: false });
    return saved;
  },
  async saveParts(slug, parts) {
    const r = await songRec(slug);
    await write('songs', slug, { ...r.data, parts: hasParts(parseParts(JSON.stringify(parts))) ? parts : {} });
  },
  async deleteSong(slug) {
    const r = await songRec(slug);
    await write('songs', slug, { ...r.data, deleted: true });
    const pls = await cloudApi.listPlaylists();
    if (pls.some(p => p.slugs.includes(slug))) await cloudApi.savePlaylists(pls.map(p => ({ ...p, slugs: p.slugs.filter(x => x !== slug) })));
  },
  async listTakes(slug) { const t = await st().get('takes', slug); return t && !t.data.deleted ? t.data.takes : []; },
  async saveTakes(slug, takes) { await write('takes', slug, { slug, takes, deleted: false }); },
  async allTakesCsv() {
    const rows = ['song,artist,take,start,duration,spot,rating,note'];
    const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    for (const s of await cloudApi.listSongs()) for (const r of takesToCsv(await cloudApi.listTakes(s.meta.slug)).trim().split('\n').slice(1)) rows.push(`${q(s.meta.title)},${q(s.meta.artist)},${r}`);
    return rows.join('\n') + '\n';
  },
  async getSettings() { return readSettings(); },
  async saveSettings(patch) {
    const { dataDir: _d, share: _s, sharePort: _p, ...rest } = patch;
    const rec = await st().get('settings', 'me');
    await write('settings', 'me', { data: { ...(rec?.data.data ?? {}), ...rest } });
    return readSettings();
  },
  async shareInfo() { return { on: false, urls: [], qr: null }; },
  // Find chords (any signed-in account; the function checks the token): the server reads Ultimate Guitar for the browser.
  async fetchLink(url) { return (await callFunction<{ sheet: string }>('chords', { action: 'sheet', url })).sheet; },
  async searchChords(query, want) { return (await callFunction<{ results: Awaited<ReturnType<Api['searchChords']>> }>('chords', { action: 'search', query, want })).results; },
  async logEvents(batch) { await sendUsage(batch); },
  async now() { return serverNow(supabase()); }, // lead/follow: everyone on the account server's clock
  async publishPlay(state) { if (state && typeof state.slug === 'string' && typeof state.anchorMs === 'number') { openPlay(); play?.send(state); } },
  async getPlay() { return play?.last ?? null; },
  async listPlaylists() { return (await st().get('playlists', 'me'))?.data.list ?? []; },
  async savePlaylists(list: Playlist[]) {
    const clean = list.map(p => ({ id: String(p.id).slice(0, 40), name: String(p.name).trim().slice(0, 80) || 'Playlist', slugs: [...new Set(p.slugs.map(String))].filter(s => /^[\p{L}\p{N}-]+$/u.test(s)) }));
    await write('playlists', 'me', { list: clean });
    emit({ type: 'changed', what: 'playlists' });
    return clean;
  },
  async findArtwork() { throw new Error(NOT_HERE); },
  async chooseArtwork() { throw new Error(NOT_HERE); },
  async getArtwork(slug) {
    // The picture chosen on the Mac: kept on this device once downloaded, so cards have it offline too.
    const rec = await st().get('songs', slug); const art = rec?.data.art;
    if (!art) return null;
    if (art.none) return { none: true as const };
    const key = `art:${slug}:${art.url ?? ''}`;
    const info = { credit: art.credit ?? '', index: art.index ?? 0, of: art.of ?? 0 };
    const kept = await st().getMeta(key);
    if (kept) return { url: kept, ...info };
    if (!navigator.onLine) return null;
    const uid = localStorage.getItem(USER_KEY);
    const { data, error } = await supabase().storage.from('artwork').download(`${uid}/${slug}.img`);
    if (error || !data) return null;
    const url = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(new Blob([data], { type: art.type ?? 'image/jpeg' })); });
    await st().setMeta(key, url);
    return { url, ...info };
  },
  async exportTakes() { return null; },
  async chooseDataDir() { return readSettings(); },
  async showDataFolder() { /* desktop only */ },
  async setPlaying() { /* the stage keeps the screen on itself (wake lock) */ },
  async toggleFullscreen() { return false; },
  async isFullscreen() { return false; },
  async openExternal(url) { window.open(url, '_blank', 'noopener'); },
  async copyText(text) { await navigator.clipboard.writeText(text); },
  async cloudStatus() { throw new Error(DESKTOP); },
  async cloudSignIn() { throw new Error(DESKTOP); },
  async cloudPreview() { throw new Error(DESKTOP); },
  async cloudLink() { throw new Error(DESKTOP); },
  async cloudSyncNow() { throw new Error(DESKTOP); },
  async cloudSignOut() { throw new Error(DESKTOP); },
  async cloudCopyDemo() { return copyDemoSongs(); },
  async listCovers() { return fetchCovers(supabase()); },
  async coversAdmin() { return navigator.onLine ? amAdmin(supabase()).catch(() => false) : false; },
  async addCover(c) { return insertCover(supabase(), c); },
  async removeCover(id) { await deleteCover(supabase(), id); },
};
