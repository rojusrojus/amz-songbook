// Offline-first sync between this device's store and the account (Supabase). Every read and write in the app goes to
// the device's store, so the app works with no internet; sync pushes what changed here and pulls what changed
// elsewhere. The server's clock stamps every change (updated_at), so devices never trust their own clocks.
//
// Conflicts (the same record changed on two devices between syncs):
//  · a song: the version already on the account keeps its place; this device's version is kept as a copy
//    ("Title (other copy)"), so nothing is lost. A deletion never beats an edit; an edit revives a deleted song.
//  · takes: both lists are merged (by when each take started).
//  · playlists: merged by playlist; this device's version of a playlist wins.
//  · settings: this device's settings win.
import type { ArtChoice, Playlist, Settings, SongMeta, Take } from '../model';
import type { SongParts } from '../parts';

/** art: the card picture chosen on the Mac (the image is in the account's storage), or {none: true}. */
export interface SongRow { slug: string; meta: SongMeta; cho: string; parts: SongParts; deleted: boolean; art?: ArtChoice | null; updated_at: string }
export interface TakesRow { slug: string; takes: Take[]; deleted: boolean; updated_at: string }
export interface PlaylistsRow { list: Playlist[]; updated_at: string }
export interface SettingsRow { data: Partial<Settings>; updated_at: string }
export interface Rows { songs: SongRow; takes: TakesRow; playlists: PlaylistsRow; settings: SettingsRow }
export type Kind = keyof Rows;
export const KINDS: Kind[] = ['songs', 'takes', 'playlists', 'settings'];
export type Data<K extends Kind> = Omit<Rows[K], 'updated_at'>;

/** A record on this device: the account version it is based on (base: its updated_at), and whether it changed here since. */
export interface Local<K extends Kind> { data: Data<K>; base: string | null; dirty: boolean }

/** Songs and takes are keyed by slug; playlists and settings are one record each. */
export const keyOf = <K extends Kind>(kind: K, d: Data<K>) => (kind === 'songs' || kind === 'takes' ? (d as unknown as { slug: string }).slug : 'me');

export interface LocalStore {
  all<K extends Kind>(kind: K): Promise<Local<K>[]>;
  get<K extends Kind>(kind: K, key: string): Promise<Local<K> | undefined>;
  put<K extends Kind>(kind: K, key: string, rec: Local<K>): Promise<void>;
  getMeta(key: string): Promise<string | undefined>;
  setMeta(key: string, value: string): Promise<void>;
}

/** The account, as sync needs it (Supabase in the app, a fake in tests). */
export interface Remote {
  /** Rows changed after `since` (all rows when null). */
  pull<K extends Kind>(kind: K, since: string | null): Promise<Rows[K][]>;
  /** Add a record; null when one with that key already exists. */
  insert<K extends Kind>(kind: K, data: Data<K>): Promise<Rows[K] | null>;
  /** Change a record, only if the account still has version `base`; null when it changed meanwhile. */
  update<K extends Kind>(kind: K, key: string, base: string, data: Data<K>): Promise<Rows[K] | null>;
  get<K extends Kind>(kind: K, key: string): Promise<Rows[K] | null>;
}

export interface SyncResult { pushed: number; pulled: number; conflicts: string[]; changed: { kind: Kind; key: string }[] }

const strip = <K extends Kind>(r: Rows[K]): Data<K> => { const { updated_at: _u, ...d } = r as Rows[K] & { updated_at: string }; return d as unknown as Data<K>; };
const clean = <K extends Kind>(r: Rows[K]): Local<K> => ({ data: strip<K>(r), base: r.updated_at, dirty: false });
/** Pull a little before the last change seen: a change stamped earlier but committed later is not missed. */
const OVERLAP_MS = 5 * 60_000;

export class Syncer {
  private running: Promise<SyncResult> | null = null;
  constructor(private local: LocalStore, private remote: Remote) {}

  /** One round: push this device's changes, then pull everyone else's. Calls made while one runs share it. */
  sync(): Promise<SyncResult> {
    this.running ??= this.round().finally(() => { this.running = null; });
    return this.running;
  }

  private async round(): Promise<SyncResult> {
    const res: SyncResult = { pushed: 0, pulled: 0, conflicts: [], changed: [] };
    for (const kind of KINDS) await this.push(kind, res);
    for (const kind of KINDS) await this.pull(kind, res);
    return res;
  }

  private async push<K extends Kind>(kind: K, res: SyncResult) {
    for (const rec of await this.local.all(kind)) {
      if (!rec.dirty) continue;
      const key = keyOf(kind, rec.data);
      const saved = rec.base === null ? await this.remote.insert(kind, rec.data) : await this.remote.update(kind, key, rec.base, rec.data);
      if (saved) { await this.settle(kind, key, rec, saved); res.pushed++; continue; }
      const server = await this.remote.get(kind, key);
      if (!server) { // gone from the account (never there, or removed): add it again
        const again = await this.remote.insert(kind, rec.data);
        if (again) { await this.settle(kind, key, rec, again); res.pushed++; }
        continue;
      }
      res.conflicts.push(`${kind}:${key}`);
      await this.resolve(kind, key, rec, server, res);
    }
  }

  /** Saved on the account: the device keeps the account's version, unless it was changed again meanwhile. */
  private async settle<K extends Kind>(kind: K, key: string, sent: Local<K>, saved: Rows[K]) {
    const now = await this.local.get(kind, key);
    if (now && now.dirty && JSON.stringify(now.data) !== JSON.stringify(sent.data)) await this.local.put(kind, key, { ...now, base: saved.updated_at });
    else await this.local.put(kind, key, clean(saved));
  }

  private async resolve<K extends Kind>(kind: K, key: string, mine: Local<K>, server: Rows[K], res: SyncResult) {
    const put = async (data: Data<K>) => { // write `data` over the account's version
      const saved = await this.remote.update(kind, key, server.updated_at, data);
      if (saved) { await this.settle(kind, key, { ...mine, data }, saved); res.pushed++; res.changed.push({ kind, key }); }
      else await this.local.put(kind, key, { data, base: server.updated_at, dirty: true }); // changed again: next round
    };
    if (kind === 'songs') {
      const m = mine.data as Data<'songs'>; const s = server as Rows['songs'];
      if (m.deleted) { await this.local.put(kind, key, clean(server)); res.changed.push({ kind, key }); return; } // an edit beats a deletion
      if (s.deleted) { await put(mine.data); return; } // an edit revives a deleted song
      const taken = new Set((await this.local.all('songs')).map(r => r.data.slug));
      let n = 1; let slug = `${key}-copy`; while (taken.has(slug)) slug = `${key}-copy-${++n}`;
      const copy: Data<'songs'> = { ...m, slug, meta: { ...m.meta, slug, title: `${m.meta.title} (other copy)` } };
      await this.local.put('songs', slug, { data: copy, base: null, dirty: true });
      const ins = await this.remote.insert('songs', copy);
      if (ins) { await this.local.put('songs', slug, clean<'songs'>(ins)); res.pushed++; }
      await this.local.put(kind, key, clean(server));
      res.changed.push({ kind, key }, { kind: 'songs', key: slug });
      return;
    }
    if (kind === 'takes') {
      const m = mine.data as Data<'takes'>; const s = server as Rows['takes'];
      const byStart = new Map<string, Take>();
      for (const t of s.deleted ? [] : s.takes) byStart.set(t.start, t);
      for (const t of m.takes) byStart.set(t.start, t);
      const takes = [...byStart.values()].sort((a, b) => a.start.localeCompare(b.start));
      await put({ ...m, takes, deleted: m.deleted && s.deleted } as unknown as Data<K>);
      return;
    }
    if (kind === 'playlists') {
      const m = (mine.data as Data<'playlists'>).list; const s = (server as Rows['playlists']).list;
      const mineIds = new Set(m.map(p => p.id));
      await put({ list: [...m, ...s.filter(p => !mineIds.has(p.id))] } as unknown as Data<K>);
      return;
    }
    await put(mine.data); // settings: this device's win
  }

  private async pull<K extends Kind>(kind: K, res: SyncResult) {
    const seen = await this.local.getMeta(`pulled:${kind}`);
    const since = seen ? new Date(new Date(seen).getTime() - OVERLAP_MS).toISOString() : null;
    let latest = seen ?? '';
    for (const row of await this.remote.pull(kind, since)) {
      if (row.updated_at > latest) latest = row.updated_at;
      const key = keyOf(kind, strip<K>(row));
      const cur = await this.local.get(kind, key);
      if (cur?.dirty) continue; // changed here meanwhile: the next push settles it
      if (cur && cur.base === row.updated_at) continue;
      await this.local.put(kind, key, clean(row));
      res.pulled++; res.changed.push({ kind, key });
    }
    if (latest) await this.local.setMeta(`pulled:${kind}`, latest);
  }
}

/** A store in memory (tests; and the shape the device's IndexedDB store follows). */
export class MemoryStore implements LocalStore {
  private recs = new Map<string, Local<Kind>>(); private meta = new Map<string, string>();
  async all<K extends Kind>(kind: K) { return [...this.recs.entries()].filter(([k]) => k.startsWith(`${kind}/`)).map(([, v]) => structuredClone(v) as Local<K>); }
  async get<K extends Kind>(kind: K, key: string) { const v = this.recs.get(`${kind}/${key}`); return v ? (structuredClone(v) as Local<K>) : undefined; }
  async put<K extends Kind>(kind: K, key: string, rec: Local<K>) { this.recs.set(`${kind}/${key}`, structuredClone(rec) as Local<Kind>); }
  async getMeta(key: string) { return this.meta.get(key); }
  async setMeta(key: string, value: string) { this.meta.set(key, value); }
}
