import { describe, expect, it } from 'vitest';
import { DAYS, handle, type Member, type Services } from '../supabase/functions/subscriber/handler';

const NOW = new Date('2026-12-07T00:00:00Z');
function svc(o: { admin?: boolean; member?: Member | null; google?: { email: string; youtube: boolean } | null; subscribed?: boolean } = {}) {
  const saved: { id: string; until: Date }[] = [];
  const s: Services = {
    caller: async t => (t === 'good' ? { id: 'u1', email: 'Fan@Example.com' } : null),
    isAdmin: async () => !!o.admin,
    member: async () => o.member ?? null,
    googleAccount: async t => (t === 'gtoken' ? (o.google === undefined ? { email: 'fan@example.com', youtube: true } : o.google) : null),
    channelId: async () => 'UCamz',
    subscribed: async (_t, ch) => ch === 'UCamz' && !!o.subscribed,
    saveSubscriber: async (id, until) => { saved.push({ id, until }); },
    now: () => NOW,
  };
  return { s, saved };
}

describe('subscriber function (AMZ subscribers get in free)', () => {
  it('needs a signed-in account', async () => {
    expect((await handle(null, {}, svc().s)).status).toBe(401);
    expect((await handle('bad', { googleToken: 'gtoken' }, svc().s)).status).toBe(401);
  });
  it('the owner and invited people go straight in, without Google', async () => {
    expect((await handle('good', {}, svc({ admin: true }).s)).body).toMatchObject({ member: true, via: 'owner' });
    expect((await handle('good', {}, svc({ member: { via: 'invite', validUntil: null } }).s)).body).toMatchObject({ member: true, via: 'invite' });
  });
  it('a subscriber gets in for 30 days', async () => {
    const { s, saved } = svc({ subscribed: true });
    const r = await handle('good', { googleToken: 'gtoken' }, s);
    expect(r.body).toEqual({ member: true, via: 'subscriber', validUntil: new Date(NOW.getTime() + DAYS * 86400_000).toISOString() });
    expect(saved).toEqual([{ id: 'u1', until: new Date(NOW.getTime() + DAYS * 86400_000) }]);
  });
  it('not subscribed: not in, and told which channel to subscribe to', async () => {
    const { s, saved } = svc({ subscribed: false });
    expect((await handle('good', { googleToken: 'gtoken' }, s)).body).toEqual({ member: false, reason: 'not-subscribed', channelId: 'UCamz' });
    expect(saved).toEqual([]);
  });
  it("someone else's Google token, a bad token or no YouTube permission is refused", async () => {
    expect((await handle('good', { googleToken: 'gtoken' }, svc({ subscribed: true, google: { email: 'other@example.com', youtube: true } }).s)).status).toBe(403);
    expect((await handle('good', { googleToken: 'nope' }, svc({ subscribed: true }).s)).status).toBe(403);
    expect((await handle('good', { googleToken: 'gtoken' }, svc({ subscribed: true, google: { email: 'fan@example.com', youtube: false } }).s)).body).toMatchObject({ reason: 'scope' });
    expect((await handle('good', {}, svc({ subscribed: true }).s)).status).toBe(400);
  });
  it('a subscriber whose 30 days ran out is checked again', async () => {
    const { s, saved } = svc({ subscribed: true, member: { via: 'subscriber', validUntil: '2026-11-01T00:00:00Z' } });
    expect((await handle('good', { googleToken: 'gtoken' }, s)).body).toMatchObject({ member: true, via: 'subscriber' });
    expect(saved).toHaveLength(1);
  });
});
