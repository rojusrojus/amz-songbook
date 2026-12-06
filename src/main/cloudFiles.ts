// The Mac's songs folder as sync's store on this device. The files stay the source: a record is "changed here" when
// its files no longer match what was last synced (a fingerprint kept in a small state file), so edits made in the
// app, or in the files by hand, are both picked up. What sync brings in is written to the files.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Data, Kind, Local, LocalStore } from '../shared/cloud/sync';
import type { ArtChoice, Settings } from '../shared/model';
import { forgetArtwork, readChoice } from './artwork';
import { SettingsFile, Store, writeAtomic } from './storage';

/** Settings that belong to this Mac only (never sent, never taken from the account). */
export const DEVICE_SETTINGS = ['dataDir', 'share', 'sharePort'] as const;

/** Card pictures in the account's storage (a fake in tests). */
export interface ArtImages {
  upload(slug: string, bytes: Buffer, type: string): Promise<void>;
  download(slug: string): Promise<Buffer | null>;
}

interface State { recs: Record<string, { base: string | null; hash: string | null }>; meta: Record<string, string> }

/** The same fingerprint for the same content, whatever the key order (the account stores JSON with its own order). */
export function fingerprint(v: unknown): string {
  const canon = (x: unknown): unknown => Array.isArray(x) ? x.map(canon)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().filter(k => (x as Record<string, unknown>)[k] !== undefined).map(k => [k, canon((x as Record<string, unknown>)[k])]))
    : x;
  return createHash('sha256').update(JSON.stringify(canon(v))).digest('hex').slice(0, 32);
}

const deletedSong = (slug: string): Data<'songs'> => ({ slug, meta: {} as Data<'songs'>['meta'], cho: '', parts: {}, deleted: true, art: null });
const deletedTakes = (slug: string): Data<'takes'> => ({ slug, takes: [], deleted: true });

export class FileStore implements LocalStore {
  private state: State;
  constructor(private dataDir: string, private statePath: string, private settings: SettingsFile, private images: ArtImages) {
    try { this.state = JSON.parse(readFileSync(statePath, 'utf8')); } catch { this.state = { recs: {}, meta: {} }; }
    this.state.recs ??= {}; this.state.meta ??= {};
  }
  private get store() { return new Store(this.dataDir); }
  private save() { writeAtomic(this.statePath, JSON.stringify(this.state)); }

  /** What the files say now (null: not on this Mac). */
  read<K extends Kind>(kind: K, key: string): Data<K> | null {
    const st = this.store;
    if (kind === 'songs') {
      if (!existsSync(join(st.songsDir, `${key}.json`))) return null;
      const s = st.getSong(key);
      return { slug: key, meta: s.meta, cho: s.cho, parts: s.parts, deleted: false, art: readChoice(this.dataDir, key) ?? null } as unknown as Data<K>;
    }
    if (kind === 'takes') {
      if (!existsSync(join(st.takesDir, `${key}.csv`))) return null;
      return { slug: key, takes: st.listTakes(key), deleted: false } as unknown as Data<K>;
    }
    if (kind === 'playlists') return existsSync(join(this.dataDir, 'playlists.json')) ? { list: st.listPlaylists() } as unknown as Data<K> : null;
    const all: Partial<Settings> = { ...this.settings.read() };
    for (const k of DEVICE_SETTINGS) delete all[k];
    return { data: all } as unknown as Data<K>;
  }

  private keys(kind: Kind): string[] {
    const st = this.store; st.ensure();
    const known = Object.keys(this.state.recs).filter(k => k.startsWith(`${kind}/`)).map(k => k.slice(kind.length + 1));
    const files = kind === 'songs' ? st.listSongs().map(s => s.meta.slug)
      : kind === 'takes' ? st.listSongs().map(s => s.meta.slug).filter(s => existsSync(join(st.takesDir, `${s}.csv`)))
      : ['me'];
    return [...new Set([...files, ...known])];
  }

  /** A record: the files (or a deletion, when synced before and now gone), and whether it changed since the last sync. */
  private local<K extends Kind>(kind: K, key: string): Local<K> | undefined {
    const s = this.state.recs[`${kind}/${key}`];
    let data = this.read(kind, key);
    if (!data) {
      if (!s || kind === 'playlists') return undefined;
      data = (kind === 'songs' ? deletedSong(key) : deletedTakes(key)) as Data<K>;
    }
    return { data, base: s?.base ?? null, dirty: !s || s.hash !== fingerprint(data) };
  }

  async all<K extends Kind>(kind: K) { return this.keys(kind).map(k => this.local(kind, k)).filter((r): r is Local<K> => !!r); }
  async get<K extends Kind>(kind: K, key: string) { return this.local(kind, key); }

  async put<K extends Kind>(kind: K, key: string, rec: Local<K>) {
    const now = this.local(kind, key);
    if (!now || fingerprint(now.data) !== fingerprint(rec.data)) await this.write(kind, key, rec.data);
    // Synced: remember what the files hold now. Still to send: no fingerprint, so it counts as changed.
    const s = { base: rec.base, hash: null as string | null }; this.state.recs[`${kind}/${key}`] = s;
    const after = this.local(kind, key);
    if (!rec.dirty && after) s.hash = fingerprint(after.data);
    this.save();
  }

  private async write<K extends Kind>(kind: K, key: string, data: Data<K>) {
    const st = this.store; st.ensure();
    if (kind === 'songs') {
      const d = data as Data<'songs'>;
      if (d.deleted) { st.deleteSong(key); forgetArtwork(this.dataDir, key); return; }
      writeAtomic(join(st.songsDir, `${key}.json`), JSON.stringify({ ...d.meta, slug: key }, null, 2) + '\n');
      writeAtomic(join(st.songsDir, `${key}.cho`), d.cho);
      st.saveParts(key, d.parts ?? {});
      await this.writeArt(key, d.art ?? null);
    } else if (kind === 'takes') {
      const d = data as Data<'takes'>;
      if (d.deleted) rmSync(join(st.takesDir, `${key}.csv`), { force: true }); else st.saveTakes(key, d.takes);
    } else if (kind === 'playlists') {
      st.savePlaylists((data as Data<'playlists'>).list);
    } else {
      const incoming = { ...(data as Data<'settings'>).data };
      for (const k of DEVICE_SETTINGS) delete incoming[k];
      this.settings.write(incoming);
    }
  }

  /** The card picture the account has for a song: the choice, and its image (fetched from the account's storage). */
  private async writeArt(slug: string, art: ArtChoice | null) {
    const dir = join(this.dataDir, 'art'); const img = join(dir, `${slug}.img`); const json = join(dir, `${slug}.json`);
    const mine = readChoice(this.dataDir, slug);
    if (!art) { if (mine) forgetArtwork(this.dataDir, slug); return; }
    if (fingerprint(mine) === fingerprint(art) && (art.none || existsSync(img))) return;
    mkdirSync(dir, { recursive: true });
    if (art.none) { rmSync(img, { force: true }); writeFileSync(json, JSON.stringify(art, null, 2) + '\n'); return; }
    const bytes = await this.images.download(slug);
    if (!bytes) return; // not in the account's storage: keep this Mac's picture
    writeFileSync(img, bytes); writeFileSync(json, JSON.stringify(art, null, 2) + '\n');
    this.state.meta[`art-up:${slug}`] = art.url;
  }

  /** Before sending a song: its picture goes to the account's storage first (once per picture). */
  async uploadArt(data: Data<'songs'>) {
    const art = data.art;
    if (data.deleted || !art || art.none || this.state.meta[`art-up:${data.slug}`] === art.url) return;
    const img = join(this.dataDir, 'art', `${data.slug}.img`);
    if (!existsSync(img)) return;
    await this.images.upload(data.slug, readFileSync(img), art.type ?? 'image/jpeg');
    this.state.meta[`art-up:${data.slug}`] = art.url; this.save();
  }

  /**
   * First link with an account that already has songs: records that are the same here and there are marked as
   * synced, so only real differences are sent (a song that differs is kept both ways, see sync.ts).
   */
  adopt<K extends Kind>(kind: K, rows: { data: Data<K>; updated_at: string }[]) {
    let same = 0;
    for (const r of rows) {
      const key = kind === 'songs' || kind === 'takes' ? (r.data as unknown as { slug: string }).slug : 'me';
      const here = this.read(kind, key);
      if (here && fingerprint(here) === fingerprint(r.data)) {
        this.state.recs[`${kind}/${key}`] = { base: r.updated_at, hash: fingerprint(here) }; same++;
        const art = (r.data as unknown as Data<"songs">).art;
        if (kind === 'songs' && art && !art.none) this.state.meta[`art-up:${key}`] = art.url;
      }
    }
    this.save();
    return same;
  }

  pending() {
    let n = 0;
    for (const kind of ['songs', 'takes', 'playlists', 'settings'] as Kind[]) for (const k of this.keys(kind)) if (this.local(kind, k)?.dirty) n++;
    return n;
  }

  async getMeta(key: string) { return this.state.meta[key]; }
  async setMeta(key: string, value: string) { this.state.meta[key] = value; this.save(); }
}
