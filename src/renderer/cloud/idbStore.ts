// This device's copy of the library (IndexedDB): every song, part, take, playlist and setting, so the app opens and
// plays with no internet. Sync (shared/cloud/sync.ts) keeps it in step with the account.
import type { Kind, Local, LocalStore } from '../../shared/cloud/sync';

const DB = 'amz-songbook'; const RECS = 'recs'; const META = 'meta';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(RECS); r.result.createObjectStore(META); };
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
}
const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export class IdbStore implements LocalStore {
  private db = open();
  private async os(name: string, mode: IDBTransactionMode) { return (await this.db).transaction(name, mode).objectStore(name); }
  async all<K extends Kind>(kind: K): Promise<Local<K>[]> {
    const range = IDBKeyRange.bound(`${kind}/`, `${kind}/￿`);
    return done((await this.os(RECS, 'readonly')).getAll(range)) as Promise<Local<K>[]>;
  }
  async get<K extends Kind>(kind: K, key: string) { return done((await this.os(RECS, 'readonly')).get(`${kind}/${key}`)) as Promise<Local<K> | undefined>; }
  async put<K extends Kind>(kind: K, key: string, rec: Local<K>) { await done((await this.os(RECS, 'readwrite')).put(rec, `${kind}/${key}`)); }
  async getMeta(key: string) { return done((await this.os(META, 'readonly')).get(key)) as Promise<string | undefined>; }
  async setMeta(key: string, value: string) { await done((await this.os(META, 'readwrite')).put(value, key)); }
  /** Signing out: this device forgets the library. */
  async clear() { await done((await this.os(RECS, 'readwrite')).clear()); await done((await this.os(META, 'readwrite')).clear()); }
}
