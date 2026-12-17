import { describe, expect, it } from 'vitest';
import { handle, type Playlists, type Services, type Song, type Takes } from '../supabase/functions/demo-copy/handler';
import { canCopyDemo, demoCopyText } from '../src/shared/demoCopy';

const ME = 'me'; const DEMO = 'demo'; const MAIN = 'main';
const song = (slug: string, p: Partial<Song> = {}): Song => ({ slug, meta: { title: slug }, cho: `{title: ${slug}}`, parts: {}, deleted: false, art: null, updated_at: '2026-12-10T00:00:00Z', ...p });

function fake(db: { songs: Record<string, Song[]>; takes?: Record<string, Takes[]>; lists?: Record<string, Playlists>; art?: string[] }) {
  const saved: { songs: Song[]; takes: Takes[]; lists: Playlists['list'] | null; art: string[] } = { songs: [], takes: [], lists: null, art: [] };
  const svc: Services = {
    async caller(t) { return t === 'gmail' ? { id: ME, email: 'VaidasMakselis@gmail.com' } : t === 'friend' ? { id: 'f', email: 'f@example.com' } : null; },
    async userId(e) { return e === 'amz-demo@example.com' ? DEMO : e === 'vaidas@makselis.ca' ? MAIN : null; },
    async songs(u) { return db.songs[u] ?? []; },
    async takes(u) { return db.takes?.[u] ?? []; },
    async playlists(u) { return db.lists?.[u] ?? null; },
    async saveSongs(u, rows) { expect(u).toBe(ME); saved.songs.push(...rows as Song[]); },
    async saveTakes(u, rows) { expect(u).toBe(ME); saved.takes.push(...rows as Takes[]); },
    async savePlaylists(u, list) { expect(u).toBe(ME); saved.lists = list; },
    async copyArt(from, to, slug) { const k = `${from}/${slug}`; if (!(db.art ?? []).includes(k)) return false; saved.art.push(`${k}→${to}`); return true; },
  };
  return { svc, saved };
}

describe('demo-copy function', () => {
  it('is only for the owner\'s Google account', async () => {
    const { svc, saved } = fake({ songs: { [DEMO]: [song('a')] } });
    expect((await handle(null, svc)).status).toBe(401);
    expect((await handle('bad', svc)).status).toBe(401);
    expect((await handle('friend', svc)).status).toBe(403);
    expect(saved.songs).toEqual([]);
    expect(canCopyDemo('vaidasmakselis@gmail.com')).toBe(true);
    expect(canCopyDemo('vaidas@makselis.ca')).toBe(false);
    expect(canCopyDemo(null)).toBe(false);
  });

  it('adds missing songs, updates older ones, keeps newer ones here, skips identical and demo-deleted ones', async () => {
    const { svc, saved } = fake({ songs: {
      [DEMO]: [song('new'), song('older-here', { cho: 'demo', updated_at: '2026-12-12T00:00:00Z' }), song('newer-here', { cho: 'demo' }), song('same'), song('gone', { deleted: true }), song('revive')],
      [ME]: [song('older-here', { cho: 'mine', updated_at: '2026-12-11T00:00:00Z' }), song('newer-here', { cho: 'mine', updated_at: '2026-12-15T00:00:00Z' }), song('same'), song('revive', { deleted: true })],
    } });
    const r = await handle('gmail', svc);
    expect(r).toEqual({ status: 200, body: { added: 2, updated: 1, kept: 1, takes: 0, playlists: 0, pictures: 0 } });
    expect(saved.songs.map(s => `${s.slug}:${s.cho}`).sort()).toEqual(['new:{title: new}', 'older-here:demo', 'revive:{title: revive}']);
    expect(saved.songs.every(s => !s.deleted && !('updated_at' in s))).toBe(true);
    expect(demoCopyText(r.body as never)).toBe('Got from the demo: 2 new songs, 1 updated. 1 song changed here more recently kept your version.');
  });

  it('merges takes by start, adds missing playlists, copies pictures from main first, then the demo', async () => {
    const t = (start: string) => ({ start });
    const { svc, saved } = fake({
      songs: { [DEMO]: [song('a', { art: { url: 'x' } as never }), song('b', { art: { url: 'y' } as never }), song('c', { art: { none: true } })] },
      takes: { [DEMO]: [{ slug: 'a', takes: [t('2'), t('1')], deleted: false, updated_at: '' }, { slug: 'b', takes: [t('5')], deleted: false, updated_at: '' }],
        [ME]: [{ slug: 'a', takes: [t('3'), t('1')], deleted: false, updated_at: '' }, { slug: 'b', takes: [t('5')], deleted: false, updated_at: '' }] },
      lists: { [DEMO]: { list: [{ id: 'p1' }, { id: 'p2' }], updated_at: '' }, [ME]: { list: [{ id: 'p2' }], updated_at: '' } },
      art: [`${MAIN}/a`, `${DEMO}/a`, `${DEMO}/b`],
    });
    const r = await handle('gmail', svc);
    expect(r.body).toMatchObject({ added: 3, takes: 1, playlists: 1, pictures: 2 });
    expect(saved.takes).toEqual([{ slug: 'a', deleted: false, takes: [t('1'), t('2'), t('3')] }]);
    expect(saved.lists).toEqual([{ id: 'p2' }, { id: 'p1' }]);
    expect(saved.art).toEqual([`${MAIN}/a→${ME}`, `${DEMO}/b→${ME}`]);
  });
});
