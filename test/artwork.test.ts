import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { artworkData, chooseArtwork, findArtwork, readChoice } from '../src/main/artwork';

const json = (d: unknown) => new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } });
afterEach(() => vi.unstubAllGlobals());

describe('card pictures', () => {
  it('best match first: the artist’s own recording; covers and remixes last or dropped', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('itunes.apple.com')) return json({ results: [
        { trackName: 'Creep (Radiohead Cover)', artistName: 'Someone', collectionName: 'Covers', artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg' },
        { trackName: 'Creep (Very 2021 Rmx)', artistName: 'Radiohead', collectionName: 'Creep (Rmx) - Single', artworkUrl100: 'https://is1-ssl.mzstatic.com/b/100x100bb.jpg' },
        { trackName: 'Creep', artistName: 'Radiohead', collectionName: 'Pablo Honey', artworkUrl100: 'https://is1-ssl.mzstatic.com/c/100x100bb.jpg' },
      ] });
      if (url.includes('Radiohead_song') || url.includes('(song)')) return new Response('', { status: 404 });
      if (url.includes('/summary/Radiohead')) return json({ title: 'Radiohead', type: 'standard', thumbnail: { source: 'https://upload.wikimedia.org/x/320px-R.jpg' } });
      return new Response('', { status: 404 });
    }));
    const c = await findArtwork('Creep', 'Radiohead');
    expect(c[0]).toMatchObject({ source: 'album', url: 'https://is1-ssl.mzstatic.com/c/600x600bb.jpg' });
    expect(c.some(x => x.url.includes('/a/'))).toBe(false); // another artist's cover is dropped
    expect(c[c.length - 1]).toMatchObject({ source: 'artist', url: 'https://upload.wikimedia.org/x/800px-R.jpg' });
  });
  it('a chosen picture is stored and served; "none" is remembered; other hosts are refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'amz-art-'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } })));
    await chooseArtwork(dir, 'creep', { source: 'album', url: 'https://is1-ssl.mzstatic.com/c/600x600bb.jpg', credit: 'Pablo Honey' }, 0, 3);
    expect(artworkData(dir, 'creep')).toMatchObject({ url: expect.stringMatching(/^data:image\/jpeg;base64,/), index: 0, of: 3 });
    await chooseArtwork(dir, 'creep', null);
    expect(readChoice(dir, 'creep')).toEqual({ none: true });
    expect(existsSync(join(dir, 'art', 'creep.img'))).toBe(false);
    await expect(chooseArtwork(dir, 'creep', { source: 'album', url: 'https://evil.example.com/x.jpg', credit: '' })).rejects.toThrow(/Apple artwork or Wikimedia/);
  });
});

describe('chord search with no results', () => {
  it('a 404 from the site is "nothing found", not an error', async () => {
    const { searchChords } = await import('../src/main/linkImport');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not found', { status: 404 })));
    await expect(searchChords('zzqx nothing')).resolves.toEqual([]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })));
    await expect(searchChords('creep')).rejects.toThrow(/503/);
  });
});

describe('playlists', () => {
  it('saved next to the songs, cleaned (no duplicates, no bad slugs), read back', async () => {
    const { Store } = await import('../src/main/storage');
    const st = new Store(mkdtempSync(join(tmpdir(), 'amz-pl-')));
    expect(st.listPlaylists()).toEqual([]);
    st.savePlaylists([{ id: 'pl-1', name: '  Friday set ', slugs: ['creep-radiohead', 'creep-radiohead', '../etc', 'fast-car'] }]);
    expect(st.listPlaylists()).toEqual([{ id: 'pl-1', name: 'Friday set', slugs: ['creep-radiohead', 'fast-car'] }]);
  });
});
