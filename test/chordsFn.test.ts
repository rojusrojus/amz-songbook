import { describe, expect, it } from 'vitest';
import { handle, isSongPage, type Services } from '../supabase/functions/chords/handler';

const svc = (calls: string[] = []): Services => ({
  caller: async t => (t === 'good' ? { id: 'u1' } : null),
  search: async (q, want) => { calls.push(`search:${q}:${want?.title ?? ''}`); return [{ title: 'Creep', artist: 'Radiohead', type: 'Chords', version: 1, rating: 4.8, votes: 100, url: 'https://tabs.ultimate-guitar.com/tab/radiohead/creep-chords-4169' }]; },
  sheet: async url => { calls.push(`sheet:${url}`); return '[G]la'; },
});

describe('chords function (web app Find chords)', () => {
  it('needs a signed-in account', async () => {
    expect((await handle(null, { action: 'search', query: 'creep' }, svc())).status).toBe(401);
    expect((await handle('bad', { action: 'search', query: 'creep' }, svc())).status).toBe(401);
  });
  it('searches with what was typed, or the song asked for', async () => {
    const calls: string[] = [];
    const r = await handle('good', { action: 'search', query: ' creep radiohead ', want: { title: 'Creep', artist: 'Radiohead' } }, svc(calls));
    expect(r.status).toBe(200);
    expect((r.body as { results: unknown[] }).results).toHaveLength(1);
    expect(calls).toEqual(['search:creep radiohead:Creep']);
    expect((await handle('good', { action: 'search', query: '  ' }, svc())).status).toBe(400);
  });
  it('fetches only Ultimate Guitar song pages', async () => {
    const calls: string[] = [];
    const ok = await handle('good', { action: 'sheet', url: 'https://tabs.ultimate-guitar.com/tab/radiohead/creep-chords-4169' }, svc(calls));
    expect(ok).toEqual({ status: 200, body: { sheet: '[G]la' } });
    for (const url of ['http://169.254.169.254/latest', 'https://example.com/tab/x', 'http://tabs.ultimate-guitar.com/tab/x', 'https://tabs.ultimate-guitar.com.evil.com/tab/x', 'not a url'])
      expect((await handle('good', { action: 'sheet', url }, svc(calls))).status).toBe(400);
    expect(calls).toHaveLength(1);
    expect(isSongPage('https://www.ultimate-guitar.com/tab/a/b-chords-1')).toBe(true);
  });
  it('unknown actions are refused', async () => {
    expect((await handle('good', { action: 'delete' }, svc())).status).toBe(400);
  });
});
