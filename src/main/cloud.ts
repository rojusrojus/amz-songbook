// The Mac app and the account (step 3): sign in once in Settings → Account, link this Mac (after a look at what
// differs, and a backup), then the songs folder and the account stay in step: after changes here, every minute, and
// when the Mac wakes. Works with no internet (it catches up later). Only the publishable key is in the app; the
// session is kept in the app's own folder.
import { amAdmin, deleteCover, fetchCovers, insertCover, type Cover, type NewCover } from '../shared/covers';
import { createClient, type SupabaseClient, type SupportedStorage } from '@supabase/supabase-js';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { CloudLinkPreview, MacCloudStatus } from '../shared/api';
import { canCopyDemo, type DemoCopyResult } from '../shared/demoCopy';
import { SupabaseRemote } from '../shared/cloud/remote';
import { KINDS, Syncer, type Data, type Kind, type Remote, type Rows } from '../shared/cloud/sync';
import { PlayChannel, serverNow } from '../shared/cloud/play';
import { clockOffset, type PlayState, type SyncEvent } from '../shared/sync';
import { FileStore, fingerprint } from './cloudFiles';
import { UsageUploader } from './cloudUsage';
import type { UsageEvent } from '../shared/api';
import { SettingsFile, Store, writeAtomic } from './storage';

declare const __AMZ_CLOUD_URL__: string;
declare const __AMZ_CLOUD_KEY__: string;
const URL_ = typeof __AMZ_CLOUD_URL__ === 'string' ? __AMZ_CLOUD_URL__ : '';
const KEY = typeof __AMZ_CLOUD_KEY__ === 'string' ? __AMZ_CLOUD_KEY__ : '';

interface Info { email: string | null; userId: string | null; linked: boolean; dataDir: string | null; last: number | null; usageBackfilled?: boolean }
const NONE: Info = { email: null, userId: null, linked: false, dataDir: null, last: null };
const strip = <K extends Kind>(r: Rows[K]) => { const { updated_at: _u, ...d } = r as Rows[K] & { updated_at: string }; return d as unknown as Data<K>; };
const isOffline = (e: unknown) => /fetch failed|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket|timed? ?out/i.test(String(e instanceof Error ? `${e.message} ${(e as { cause?: unknown }).cause ?? ''}` : e));

/** The account session, in a file only this user can read (the app's own folder). */
function fileStorage(path: string): SupportedStorage {
  const read = (): Record<string, string> => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return {}; } };
  const write = (v: Record<string, string>) => { writeAtomic(path, JSON.stringify(v)); try { chmodSync(path, 0o600); } catch { /* ignore */ } };
  return {
    getItem: k => read()[k] ?? null,
    setItem: (k, v) => write({ ...read(), [k]: v }),
    removeItem: k => { const v = read(); delete v[k]; write(v); },
  };
}

export class MacCloud {
  private info: Info;
  private db: SupabaseClient | null = null;
  private status: Omit<MacCloudStatus, 'configured' | 'email' | 'linked' | 'last'> = { state: 'idle', pending: 0 };
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null; private every: NodeJS.Timeout | null = null;
  /** True while this module tells the screens what sync changed (those events must not start another sync). */
  quiet = false;
  /** Lead/follow with the devices on the account: their playback comes in here; the Mac's (and its Wi-Fi iPad's) goes out. */
  private play: PlayChannel | null = null;
  /** Server clock − this Mac's clock (ms), measured every 30 s; null until measured. */
  private offset: number | null = null; private rtt = Infinity;
  private clockTimer: NodeJS.Timeout | null = null;
  /** True while a state from the channel is handed to the screens (it must not go back out). */
  forwarding = false;
  /** The account ended this Mac's sign-in (its session is gone, e.g. after signing out everywhere): every request
   * would be refused, so sync and the covers wait and Settings → Account asks to sign in again. */
  private sessionLost = false;

  constructor(private dir: string, private settings: SettingsFile, private publish: (e: SyncEvent) => void) {
    try { this.info = { ...NONE, ...JSON.parse(readFileSync(this.infoPath, 'utf8')) }; } catch { this.info = { ...NONE }; }
  }
  private get infoPath() { return join(this.dir, 'cloud.json'); }
  private get statePath() { return join(this.dir, 'cloud-sync.json'); }
  private saveInfo(p: Partial<Info>) { this.info = { ...this.info, ...p }; writeAtomic(this.infoPath, JSON.stringify(this.info)); }

  private client() {
    if (!URL_ || !KEY) throw new Error('This build has no account set up.');
    if (!this.db) {
      this.db = createClient(URL_, KEY, { auth: { storage: fileStorage(join(this.dir, 'cloud-auth.json')), storageKey: 'amz-mac-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
      this.db.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && this.info.userId) this.sessionLost = true; });
    }
    return this.db;
  }
  /** True when signed in here and the account still has this Mac's session. Without one, requests go out with only the
   * app's key and the account refuses them all (sync, covers, usage), so this is checked first. */
  async hasSession(): Promise<boolean> {
    if (!this.info.userId) return false;
    const { data } = await this.client().auth.getSession();
    this.sessionLost = !data.session;
    return !this.sessionLost;
  }
  private static readonly ENDED = 'Your sign-in on this Mac has ended. Sign in again below to keep syncing (changes made here wait on this Mac).';
  private files() {
    const db = this.client(); const uid = this.info.userId!;
    return new FileStore(this.settings.read().dataDir, this.statePath, this.settings, {
      async upload(slug, bytes, type) {
        const { error } = await db.storage.from('artwork').upload(`${uid}/${slug}.img`, bytes, { contentType: type, upsert: true });
        if (error) throw new Error(`picture: ${error.message}`);
      },
      async download(slug) {
        const { data, error } = await db.storage.from('artwork').download(`${uid}/${slug}.img`);
        return error || !data ? null : Buffer.from(await data.arrayBuffer());
      },
    });
  }
  /** The account, with pictures sent to storage before the song that shows them. */
  private remote(files: FileStore): Remote {
    const inner = new SupabaseRemote(this.client());
    return {
      pull: (k, s) => inner.pull(k, s),
      get: (k, key) => inner.get(k, key),
      insert: async (k, d) => { if (k === 'songs') await files.uploadArt(d as Data<'songs'>); return inner.insert(k, d); },
      update: async (k, key, b, d) => { if (k === 'songs') await files.uploadArt(d as Data<'songs'>); return inner.update(k, key, b, d); },
    };
  }

  // The usage log goes to the account too (as the web app's does); it waits while signed out or offline.
  private usage: UsageUploader | null = null;
  private get usageQ() { return (this.usage ??= new UsageUploader(this.dir)); }
  logUsage(events: Partial<UsageEvent>[]) {
    if (this.settings.read().usageLog === false) return;
    this.usageQ.add(events);
    if (this.info.userId) void this.usageQ.flush(this.client());
  }
  /** Once per Mac: the log kept here before this, so the account has the whole history. */
  private sendUsageHistory() {
    if (!this.info.userId || this.settings.read().usageLog === false) return;
    if (!this.info.usageBackfilled) {
      const dir = this.settings.read().dataDir;
      this.usageQ.backfill([join(dir, 'usage-log.1.jsonl'), join(dir, 'usage-log.jsonl')]);
      this.saveInfo({ usageBackfilled: true });
    }
    void this.usageQ.flush(this.client());
  }

  // AMZ covers, through the account this Mac is signed in to. Signed out (or the sign-in ended): an error that says so,
  // and the Covers page keeps showing the last list it had.
  async covers(): Promise<Cover[]> {
    if (!this.info.userId) throw new Error('Sign in to the account in Settings → Account to see AMZ covers.');
    if (!(await this.hasSession())) throw new Error('Your sign-in on this Mac has ended: sign in again in Settings → Account to see AMZ covers.');
    return fetchCovers(this.client());
  }
  async coversAdmin(): Promise<boolean> { return this.info.userId ? amAdmin(this.client()).catch(() => false) : false; }
  async addCover(c: NewCover): Promise<Cover> { if (!this.info.userId) throw new Error('Sign in to the account first (Settings → Account).'); return insertCover(this.client(), c); }
  async removeCover(id: string): Promise<void> { if (!this.info.userId) throw new Error('Sign in to the account first.'); return deleteCover(this.client(), id); }

  /** "Get the demo songs" (the owner's Google account only; checked by the server): copy, then bring them to this Mac. */
  async copyDemo(): Promise<DemoCopyResult> {
    if (!this.info.userId || !canCopyDemo(this.info.email)) throw new Error('This is for the owner\'s account only.');
    const { data, error } = await this.client().functions.invoke('demo-copy', { body: {} });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      const msg = ctx ? await ctx.json().then((j: { error?: string }) => j.error).catch(() => undefined) : undefined;
      throw new Error(msg ?? (isOffline(error) ? 'No internet: try again when online.' : error.message));
    }
    if (this.info.linked) await this.syncNow();
    return data as DemoCopyResult;
  }

  getStatus(): MacCloudStatus {
    return { configured: !!URL_ && !!KEY, email: this.info.email, linked: this.info.linked, last: this.info.last, ...this.status, signedOut: this.sessionLost || undefined };
  }

  async signIn(email: string, password: string): Promise<CloudLinkPreview> {
    const { data, error } = await this.client().auth.signInWithPassword({ email: email.trim(), password });
    if (error || !data.user) throw new Error(/invalid/i.test(error?.message ?? '') ? 'Wrong email or password.' : isOffline(error) ? 'No internet: try again when online.' : error?.message ?? 'Could not sign in.');
    const again = this.info.userId === data.user.id && this.info.linked && this.info.dataDir === this.settings.read().dataDir;
    if (this.info.userId && this.info.userId !== data.user.id) rmSync(this.statePath, { force: true }); // another account
    this.sessionLost = false;
    // Signing in again to the same account after the sign-in ended: this Mac stays linked and carries on syncing.
    this.saveInfo({ email: data.user.email ?? email, userId: data.user.id, linked: again });
    if (again) { this.status = { state: 'idle', pending: this.status.pending }; this.stop(); this.start(); } // start() syncs; lead/follow reopens signed in
    return this.preview();
  }

  /** What linking would do, in counts (never lyrics). */
  async preview(): Promise<CloudLinkPreview> {
    if (!this.info.userId) throw new Error('Not signed in.');
    const files = this.files();
    const rows = (await new SupabaseRemote(this.client()).pull('songs', null)).filter(r => !r.deleted);
    const here = new Store(this.settings.read().dataDir).listSongs().map(s => s.meta.slug);
    const there = new Map(rows.map(r => [r.slug, r]));
    let same = 0; let differ = 0;
    for (const slug of here) {
      const r = there.get(slug); if (!r) continue;
      if (fingerprint(files.read('songs', slug)) === fingerprint(strip<'songs'>(r))) same++; else differ++;
    }
    return { same, differ, onlyMac: here.filter(s => !there.has(s)).length, onlyAccount: rows.filter(r => !here.includes(r.slug)).length };
  }

  /** Link this Mac: a backup of the songs folder, then the first sync. Returns where the backup is. */
  async link(): Promise<string> {
    if (!this.info.userId) throw new Error('Not signed in.');
    const dataDir = this.settings.read().dataDir;
    const backup = join(dataDir, `backup-before-sync-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    mkdirSync(backup, { recursive: true });
    for (const f of ['songs', 'takes', 'art', 'playlists.json']) if (existsSync(join(dataDir, f))) cpSync(join(dataDir, f), join(backup, f), { recursive: true });
    rmSync(this.statePath, { force: true });
    const files = this.files(); const remote = new SupabaseRemote(this.client());
    for (const kind of KINDS) files.adopt(kind, (await remote.pull(kind, null)).map(r => ({ data: strip(r), updated_at: r.updated_at })));
    this.saveInfo({ linked: true, dataDir });
    this.start();
    await this.syncNow();
    return backup;
  }

  async signOut() {
    this.stop();
    // The usage waiting to go belongs to this account: send what can be sent, drop the rest (never to another account).
    if (this.info.userId) await Promise.race([this.usageQ.flush(this.client()), new Promise(r => setTimeout(r, 3000))]);
    this.usageQ.clear();
    try { await this.client().auth.signOut({ scope: 'local' }); } catch { /* offline: the session file goes anyway */ }
    rmSync(join(this.dir, 'cloud-auth.json'), { force: true }); rmSync(this.statePath, { force: true });
    this.saveInfo({ ...NONE, usageBackfilled: this.info.usageBackfilled }); this.status = { state: 'idle', pending: 0 }; // the old log went once, to the first account
  }

  /** One sync round (calls made while one runs share it). */
  syncNow(): Promise<void> {
    if (!this.info.linked) return Promise.resolve();
    this.running ??= this.round().finally(() => { this.running = null; });
    return this.running;
  }

  private async round() {
    if (this.settings.read().dataDir !== this.info.dataDir) {
      this.saveInfo({ linked: false }); rmSync(this.statePath, { force: true });
      this.status = { state: 'error', pending: 0, error: 'The songs folder changed: link this Mac again in Settings → Account.' };
      return;
    }
    const files = this.files();
    // A folder that suddenly lost many songs (a drive not connected, files moved away) is not a reason to delete them
    // from the account and every device: sync waits until they are back, or the Mac is linked again.
    const songs = await files.all('songs');
    const gone = songs.filter(r => r.dirty && r.data.deleted).length; const synced = songs.filter(r => r.base).length;
    if (gone >= 3 && gone > synced / 4) {
      this.status = { state: 'error', pending: files.pending(), error: `${gone} songs are missing from the songs folder, so sync is paused. Put them back, or link this Mac again.` };
      return;
    }
    try {
      if (!(await this.hasSession())) { this.status = { state: 'error', pending: files.pending(), error: MacCloud.ENDED }; return; }
    } catch (e) {
      if (isOffline(e)) { this.status = { state: 'offline', pending: files.pending() }; return; }
      throw e;
    }
    this.status = { ...this.status, state: 'syncing' };
    try {
      const r = await new Syncer(files, this.remote(files)).sync();
      this.saveInfo({ last: Date.now() });
      this.status = { state: 'idle', pending: files.pending(), error: undefined };
      this.quiet = true;
      try {
        for (const c of r.changed) {
          if (c.kind === 'songs') { this.publish({ type: 'changed', what: 'song', slug: c.key }); this.publish({ type: 'changed', what: 'art', slug: c.key }); }
          else if (c.kind === 'playlists') this.publish({ type: 'changed', what: 'playlists' });
        }
        if (r.changed.length) this.publish({ type: 'changed', what: 'library' });
      } finally { this.quiet = false; }
    } catch (e) {
      const offline = isOffline(e);
      this.status = { state: offline ? 'offline' : 'error', pending: files.pending(), error: offline ? undefined : String(e instanceof Error ? e.message : e) };
    }
  }

  /** Something changed here: sync shortly (changes in a row go together). */
  soon() { if (!this.info.linked || this.quiet) return; if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => void this.syncNow(), 2000); }

  start() {
    if (!this.info.linked || this.every) return;
    this.every = setInterval(() => { void this.syncNow(); this.sendUsageHistory(); }, 60_000);
    void this.syncNow();
    this.sendUsageHistory();
    this.startPlay();
  }
  stop() {
    if (this.every) clearInterval(this.every); if (this.timer) clearTimeout(this.timer); if (this.clockTimer) clearInterval(this.clockTimer);
    this.every = this.timer = this.clockTimer = null;
    void this.play?.close(); this.play = null; this.offset = null; this.rtt = Infinity;
  }

  // ---- lead/follow over the account (the Mac's own clock stays the one its window and Wi-Fi devices use) ----
  private startPlay() {
    if (this.play || !this.info.userId) return;
    this.play = new PlayChannel(this.client(), this.info.userId, s => {
      if (this.offset === null) return; // can't place it in time yet
      this.forwarding = true;
      try { this.publish({ type: 'play', state: { ...s, anchorMs: s.anchorMs - this.offset } }); } finally { this.forwarding = false; }
    });
    void this.play.open().catch(() => { this.play = null; });
    void this.calibrate(); this.clockTimer = setInterval(() => void this.calibrate(), 30_000);
  }
  private async calibrate() {
    if (this.sessionLost) return;
    const samples: [number, number, number][] = [];
    try { for (let i = 0; i < 7; i++) { const t0 = Date.now(); const srv = await serverNow(this.client()); samples.push([t0, srv, Date.now()]); } } catch { return; }
    const r = clockOffset(samples);
    if (this.offset === null || r.rtt <= this.rtt * 2) { this.offset = r.offset; this.rtt = r.rtt; }
  }
  /** The Mac's window (or an iPad on its Wi-Fi) leads: tell the devices on the account, on the server's clock. */
  sendPlay(s: PlayState) {
    if (this.forwarding || this.offset === null || !this.play) return;
    this.play.send({ ...s, anchorMs: s.anchorMs + this.offset });
  }
}
