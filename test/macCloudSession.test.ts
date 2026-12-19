import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MacCloud } from '../src/main/cloud';
import { SettingsFile } from '../src/main/storage';

// The Mac app thinks it is signed in (cloud.json has the account) but the account no longer has its session: every
// request would go out with only the app's key and be refused. It must say so, not show an empty covers list.
function setup(session: unknown) {
  const dir = mkdtempSync(join(tmpdir(), 'amz-maccloud-'));
  const data = join(dir, 'songs-folder'); mkdirSync(data, { recursive: true });
  const settings = new SettingsFile(join(dir, 'settings.json'));
  settings.write({ dataDir: data });
  writeFileSync(join(dir, 'cloud.json'), JSON.stringify({ email: 'me@example.com', userId: 'u1', linked: true, dataDir: data, last: null }));
  const asked: string[] = [];
  const fake = {
    auth: { getSession: async () => ({ data: { session } }) },
    from: (t: string) => { asked.push(t); const q = { select: () => q, order: () => q, then: (f: (r: unknown) => unknown) => f({ data: [{ id: '1', title: 'How Low', artist: 'José González', youtube_id: 'UrRR2DblheM', released_on: '2026-12-10', publish_at: null }], error: null }) }; return q; },
  };
  const cloud = new MacCloud(dir, settings, () => undefined);
  (cloud as unknown as { client: () => unknown }).client = () => fake;
  return { cloud, asked };
}

describe('Mac app: the account ended its sign-in', () => {
  it('covers: says to sign in again, and asks the account nothing', async () => {
    const { cloud, asked } = setup(null);
    await expect(cloud.covers()).rejects.toThrow(/sign in again/i);
    expect(asked).toEqual([]);
    expect(cloud.getStatus().signedOut).toBe(true);
  });

  it('sync: stops with a message instead of sending refused requests', async () => {
    const { cloud, asked } = setup(null);
    await cloud.syncNow();
    const s = cloud.getStatus();
    expect(s.state).toBe('error');
    expect(s.error).toMatch(/sign in again/i);
    expect(asked).toEqual([]);
  });

  it('with a session: the covers load as before', async () => {
    const { cloud } = setup({ access_token: 'x' });
    expect((await cloud.covers()).map(c => c.youtubeId)).toEqual(['UrRR2DblheM']);
    expect(cloud.getStatus().signedOut).toBeUndefined();
  });
});
