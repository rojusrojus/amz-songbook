import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileStore } from '../src/main/cloudFiles';
import { SettingsFile, Store } from '../src/main/storage';
import { KINDS, Syncer, type Data } from '../src/shared/cloud/sync';
import { newMeta, type Take } from '../src/shared/model';
import { FakeRemote } from './fakeRemote';

const take = (start: string): Take => ({ take: 1, start, durationSec: 60, spot: '', rating: '', note: '' });

function mac(remote = new FakeRemote()) {
  const dir = mkdtempSync(join(tmpdir(), 'amz-cloudfiles-')); const data = join(dir, 'data');
  const settings = new SettingsFile(join(dir, 'settings.json')); settings.write({ dataDir: data, share: true, theme: 'dark' });
  const store = new Store(data);
  const pics = new Map<string, Buffer>(); const uploads: string[] = [];
  const images = { async upload(slug: string, b: Buffer) { uploads.push(slug); pics.set(slug, b); }, async download(slug: string) { return pics.get(slug) ?? null; } };
  const files = () => new FileStore(data, join(dir, 'state.json'), settings, images);
  const remoteWithArt = { ...remote, pull: remote.pull.bind(remote), get: remote.get.bind(remote),
    insert: async (k: never, d: never) => { if (k === 'songs') await files().uploadArt(d); return remote.insert(k, d); },
    update: async (k: never, key: string, b: string, d: never) => { if (k === 'songs') await files().uploadArt(d); return remote.update(k, key, b, d); } };
  const sync = () => new Syncer(files(), remoteWithArt as never).sync();
  const addSong = (slug: string, cho: string) => store.saveSong({ ...newMeta({ title: slug }), slug }, cho);
  return { dir, data, settings, store, files, sync, remote, pics, uploads, addSong };
}

describe('the Mac songs folder and the account', () => {
  it('first link with the same songs already in the account: nothing is sent or written', async () => {
    const m = mac();
    m.addSong('river', '[G]one'); m.store.saveTakes('river', [take('2026-12-01T10:00')]); m.store.savePlaylists([{ id: 'p', name: 'Gig', slugs: ['river'] }]);
    for (const kind of KINDS) for (const r of await m.files().all(kind)) await m.remote.insert(kind, JSON.parse(JSON.stringify(r.data)));
    const before = readFileSync(join(m.data, 'songs/river.json'), 'utf8');
    for (const kind of KINDS) m.files().adopt(kind, (await m.remote.pull(kind, null)).map(({ updated_at, ...d }) => ({ data: d as never, updated_at })));
    const r = await m.sync();
    expect(r).toMatchObject({ pushed: 0, pulled: 0, conflicts: [] });
    expect(readFileSync(join(m.data, 'songs/river.json'), 'utf8')).toBe(before);
    expect(m.files().pending()).toBe(0);
  });

  it('an edit made in the app or by hand goes to the account; one from the account lands in the files', async () => {
    const m = mac();
    m.addSong('river', '[G]one'); await m.sync();
    writeFileSync(join(m.data, 'songs/river.cho'), '[G]edited by hand');
    expect(m.files().pending()).toBe(1);
    expect((await m.sync()).pushed).toBe(1);
    expect((await m.remote.get('songs', 'river'))!.cho).toBe('[G]edited by hand');
    const row = (await m.remote.get('songs', 'river'))!;
    await m.remote.update('songs', 'river', row.updated_at, { ...row, updated_at: undefined, cho: '[C]from the iPad', meta: { ...row.meta, status: 'ready' } } as never);
    const r = await m.sync();
    expect(r.changed).toContainEqual({ kind: 'songs', key: 'river' });
    expect(readFileSync(join(m.data, 'songs/river.cho'), 'utf8')).toBe('[C]from the iPad');
    expect(m.store.readMeta('river').status).toBe('ready');
    expect(await m.sync()).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('a song added on the iPad, with takes, comes to the Mac and stays put', async () => {
    const m = mac();
    await m.remote.insert('songs', { slug: 'new-one', meta: { ...newMeta({ title: 'New One' }), slug: 'new-one' }, cho: '[D]x', parts: {}, deleted: false, art: null });
    await m.remote.insert('takes', { slug: 'new-one', takes: [take('2026-12-02T10:00'), take('2026-12-03T10:00')], deleted: false });
    await m.sync();
    expect(m.store.listSongs().map(s => s.meta.title)).toContain('New One');
    expect(m.store.listTakes('new-one')).toHaveLength(2);
    expect(await m.sync()).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('deleting: on the Mac it goes to the account; from the account it leaves the folder', async () => {
    const m = mac();
    m.addSong('a', 'x'); m.addSong('b', 'y'); await m.sync();
    m.store.deleteSong('a'); await m.sync();
    expect((await m.remote.get('songs', 'a'))!.deleted).toBe(true);
    const row = (await m.remote.get('songs', 'b'))!;
    await m.remote.update('songs', 'b', row.updated_at, { ...row, updated_at: undefined, deleted: true } as never);
    await m.sync();
    expect(existsSync(join(m.data, 'songs/b.json'))).toBe(false);
    expect(await m.sync()).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('card pictures: sent once with the song; a different one from the account is fetched', async () => {
    const m = mac();
    m.addSong('river', 'x'); mkdirSync(join(m.data, 'art'));
    writeFileSync(join(m.data, 'art/river.img'), 'IMG1'); writeFileSync(join(m.data, 'art/river.json'), JSON.stringify({ source: 'album', url: 'https://a/1.jpg', credit: 'c', type: 'image/jpeg' }));
    await m.sync(); await m.sync();
    expect(m.uploads).toEqual(['river']);
    expect((await m.remote.get('songs', 'river'))!.art?.url).toBe('https://a/1.jpg');
    m.pics.set('river', Buffer.from('IMG2'));
    const row = (await m.remote.get('songs', 'river'))!;
    await m.remote.update('songs', 'river', row.updated_at, { ...row, updated_at: undefined, art: { source: 'album', url: 'https://a/2.jpg', credit: 'c2', type: 'image/jpeg' } } as never);
    await m.sync();
    expect(readFileSync(join(m.data, 'art/river.img'), 'utf8')).toBe('IMG2');
    expect(JSON.parse(readFileSync(join(m.data, 'art/river.json'), 'utf8')).url).toBe('https://a/2.jpg');
    expect(m.uploads).toEqual(['river']);
  });

  it('settings: shared ones come from the account; the songs folder and Wi-Fi sharing stay this Mac\'s', async () => {
    const m = mac();
    await m.sync();
    const row = (await m.remote.get('settings', 'me'))!;
    expect(row.data).not.toHaveProperty('dataDir'); expect(row.data).not.toHaveProperty('share');
    await m.remote.update('settings', 'me', row.updated_at, { data: { ...row.data, theme: 'light', dataDir: '/elsewhere', share: false } } as Data<'settings'>);
    await m.sync();
    const s = m.settings.read();
    expect(s).toMatchObject({ theme: 'light', dataDir: m.data, share: true });
  });

  it('a song that differs at the first link is kept both ways', async () => {
    const m = mac();
    m.addSong('river', 'mac version');
    await m.remote.insert('songs', { slug: 'river', meta: { ...newMeta({ title: 'river' }), slug: 'river' }, cho: 'account version', parts: {}, deleted: false, art: null });
    for (const kind of KINDS) m.files().adopt(kind, (await m.remote.pull(kind, null)).map(({ updated_at, ...d }) => ({ data: d as never, updated_at })));
    const r = await m.sync();
    expect(r.conflicts).toEqual(['songs:river']);
    expect(readFileSync(join(m.data, 'songs/river.cho'), 'utf8')).toBe('account version');
    expect(readFileSync(join(m.data, 'songs/river-copy.cho'), 'utf8')).toBe('mac version');
    expect((await m.remote.get('songs', 'river-copy'))!.meta.title).toBe('river (other copy)');
    rmSync(m.dir, { recursive: true, force: true });
  });
});
