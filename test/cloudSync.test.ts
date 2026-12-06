import { describe, expect, it } from 'vitest';
import { keyOf, MemoryStore, Syncer, type Data, type Kind, type Remote, type Rows } from '../src/shared/cloud/sync';
import { newMeta, type Take } from '../src/shared/model';

/** The account, in memory: server clock stamps every write. */
class FakeRemote implements Remote {
  rows = new Map<string, Rows[Kind]>(); private t = Date.parse('2026-12-06T00:00:00Z');
  private stamp() { this.t += 1000; return new Date(this.t).toISOString(); }
  async pull<K extends Kind>(kind: K, since: string | null) {
    return [...this.rows.entries()].filter(([k, r]) => k.startsWith(`${kind}/`) && (!since || r.updated_at > since)).map(([, r]) => structuredClone(r) as Rows[K]);
  }
  async insert<K extends Kind>(kind: K, data: Data<K>) {
    const k = `${kind}/${keyOf(kind, data)}`; if (this.rows.has(k)) return null;
    const r = { ...structuredClone(data), updated_at: this.stamp() } as unknown as Rows[K]; this.rows.set(k, r); return structuredClone(r);
  }
  async update<K extends Kind>(kind: K, key: string, base: string, data: Data<K>) {
    const k = `${kind}/${key}`; const cur = this.rows.get(k); if (!cur || cur.updated_at !== base) return null;
    const r = { ...structuredClone(data), updated_at: this.stamp() } as unknown as Rows[K]; this.rows.set(k, r); return structuredClone(r);
  }
  async get<K extends Kind>(kind: K, key: string) { const r = this.rows.get(`${kind}/${key}`); return r ? (structuredClone(r) as Rows[K]) : null; }
}

const song = (slug: string, title: string, cho = '') => ({ slug, meta: { ...newMeta({ title }), slug }, cho, parts: {}, deleted: false });
async function edit(store: MemoryStore, slug: string, f: (d: Data<'songs'>) => Data<'songs'>) {
  const cur = await store.get('songs', slug);
  await store.put('songs', slug, { data: f(cur?.data ?? song(slug, slug)), base: cur?.base ?? null, dirty: true });
}
const take = (start: string, rating: Take['rating'] = ''): Take => ({ take: 1, start, durationSec: 60, spot: '', rating, note: '' });

function setup() {
  const remote = new FakeRemote();
  const a = new MemoryStore(); const b = new MemoryStore();
  return { remote, a, b, sa: new Syncer(a, remote), sb: new Syncer(b, remote) };
}

describe('cloud sync', () => {
  it('a song added offline on one device reaches the other', async () => {
    const { a, b, sa, sb } = setup();
    await edit(a, 'river', () => song('river', 'River', '[G]words'));
    expect((await sa.sync()).pushed).toBe(1);
    const r = await sb.sync();
    expect(r.pulled).toBe(1); expect(r.changed).toContainEqual({ kind: 'songs', key: 'river' });
    expect((await b.get('songs', 'river'))?.data.cho).toBe('[G]words');
    expect((await a.get('songs', 'river'))?.dirty).toBe(false);
  });

  it('nothing pulled twice; an edit goes back and forth', async () => {
    const { a, b, sa, sb } = setup();
    await edit(a, 'river', () => song('river', 'River')); await sa.sync(); await sb.sync();
    expect((await sb.sync()).pulled).toBe(0);
    await edit(b, 'river', d => ({ ...d, cho: 'new' })); await sb.sync();
    await sa.sync();
    expect((await a.get('songs', 'river'))?.data.cho).toBe('new');
  });

  it('the same song changed on two devices: the account keeps the first, the second is kept as a copy', async () => {
    const { a, b, sa, sb } = setup();
    await edit(a, 'river', () => song('river', 'River', 'v0')); await sa.sync(); await sb.sync();
    await edit(a, 'river', d => ({ ...d, cho: 'from A' }));
    await edit(b, 'river', d => ({ ...d, cho: 'from B' }));
    await sa.sync();
    const r = await sb.sync();
    expect(r.conflicts).toEqual(['songs:river']);
    expect((await b.get('songs', 'river'))?.data.cho).toBe('from A');
    const copy = (await b.get('songs', 'river-copy'))!;
    expect(copy.data.cho).toBe('from B'); expect(copy.data.meta.title).toBe('River (other copy)'); expect(copy.dirty).toBe(false);
    await sa.sync();
    expect((await a.get('songs', 'river-copy'))?.data.cho).toBe('from B');
  });

  it('a deletion never beats an edit; an edit revives a deleted song', async () => {
    const { a, b, sa, sb } = setup();
    await edit(a, 'river', () => song('river', 'River', 'v0')); await sa.sync(); await sb.sync();
    await edit(a, 'river', d => ({ ...d, deleted: true }));
    await edit(b, 'river', d => ({ ...d, cho: 'kept' }));
    await sb.sync(); await sa.sync();
    expect((await a.get('songs', 'river'))?.data).toMatchObject({ deleted: false, cho: 'kept' });
    // now deleted on the account, edited on B (offline) → back
    await edit(a, 'river', d => ({ ...d, deleted: true })); await sa.sync();
    await edit(b, 'river', d => ({ ...d, cho: 'again' }));
    await sb.sync(); await sa.sync();
    expect((await a.get('songs', 'river'))?.data).toMatchObject({ deleted: false, cho: 'again' });
  });

  it('takes from two devices are merged', async () => {
    const { a, b, sa, sb, remote } = setup();
    await a.put('takes', 'river', { data: { slug: 'river', takes: [take('2026-12-01T10:00')], deleted: false }, base: null, dirty: true });
    await sa.sync(); await sb.sync();
    await a.put('takes', 'river', { ...(await a.get('takes', 'river'))!, data: { slug: 'river', takes: [take('2026-12-01T10:00'), take('2026-12-02T10:00')], deleted: false }, dirty: true });
    await b.put('takes', 'river', { ...(await b.get('takes', 'river'))!, data: { slug: 'river', takes: [take('2026-12-01T10:00', 'keeper'), take('2026-12-03T10:00')], deleted: false }, dirty: true });
    await sa.sync(); await sb.sync();
    const merged = (await remote.get('takes', 'river'))!.takes;
    expect(merged.map(t => t.start)).toEqual(['2026-12-01T10:00', '2026-12-02T10:00', '2026-12-03T10:00']);
    expect(merged[0].rating).toBe('keeper');
  });

  it('playlists merge by playlist; settings: this device wins', async () => {
    const { a, b, sa, sb, remote } = setup();
    await a.put('playlists', 'me', { data: { list: [{ id: 'p1', name: 'Gig', slugs: [] }] }, base: null, dirty: true });
    await b.put('playlists', 'me', { data: { list: [{ id: 'p2', name: 'Practice', slugs: [] }] }, base: null, dirty: true });
    await sa.sync(); await sb.sync();
    expect((await remote.get('playlists', 'me'))!.list.map(p => p.id)).toEqual(['p2', 'p1']);
    await a.put('settings', 'me', { data: { data: { theme: 'light' } }, base: null, dirty: true });
    await b.put('settings', 'me', { data: { data: { theme: 'dark' } }, base: null, dirty: true });
    await sa.sync(); await sb.sync();
    expect((await remote.get('settings', 'me'))!.data.theme).toBe('dark');
  });

  it('a change made while a sync runs is not lost', async () => {
    const { a, sa } = setup();
    await edit(a, 'river', () => song('river', 'River', 'one'));
    const run = sa.sync();
    await edit(a, 'river', d => ({ ...d, cho: 'two' })); // before the push settles
    await run;
    const rec = (await a.get('songs', 'river'))!;
    expect(rec.data.cho).toBe('two'); expect(rec.dirty).toBe(true);
    await sa.sync();
    expect((await a.get('songs', 'river'))!.dirty).toBe(false);
  });

  it('works again after being offline (the account unreachable)', async () => {
    const { a, sa, remote } = setup();
    const real = remote.insert.bind(remote);
    remote.insert = async () => { throw new Error('offline'); };
    await edit(a, 'river', () => song('river', 'River'));
    await expect(sa.sync()).rejects.toThrow('offline');
    expect((await a.get('songs', 'river'))!.dirty).toBe(true);
    remote.insert = real;
    expect((await sa.sync()).pushed).toBe(1);
  });
});
