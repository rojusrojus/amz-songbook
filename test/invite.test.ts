import { describe, expect, it } from 'vitest';
import { handle, type Person, type Services } from '../supabase/functions/invite/handler';

const OWNER = 'owner-id';
function fake(people: Person[]) {
  const calls: string[] = [];
  const svc: Services = {
    async caller(token) { return token === 'owner-token' ? { id: OWNER } : token === 'friend-token' ? { id: 'friend-id' } : null; },
    async isAdmin(id) { return id === OWNER; },
    async listPeople() { return people; },
    async link(type, email, to) { calls.push(`${type} ${email} ${to}`); return `https://x.supabase.co/auth/v1/verify?type=${type}`; },
    async removeAccount(id) { calls.push(`remove ${id}`); },
  };
  return { svc, calls };
}
const person = (p: Partial<Person>): Person => ({ id: 'p', email: 'p@example.com', invitedAt: null, lastSignIn: null, hasPassword: false, admin: false, ...p });
const SITE = 'https://amz-songbook.vercel.app';

describe('invite function', () => {
  it('refuses anyone signed out or not the owner', async () => {
    const { svc, calls } = fake([]);
    expect((await handle(null, { action: 'list' }, svc, SITE)).status).toBe(401);
    expect((await handle('bad', { action: 'list' }, svc, SITE)).status).toBe(401);
    expect((await handle('friend-token', { action: 'invite', email: 'a@example.com' }, svc, SITE)).status).toBe(403);
    expect((await handle('friend-token', { action: 'remove', id: 'x' }, svc, SITE)).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('lists people without the owner', async () => {
    const { svc } = fake([person({ id: OWNER, admin: true }), person({ id: 'a' })]);
    const r = await handle('owner-token', { action: 'list' }, svc, SITE);
    expect((r.body as { people: Person[] }).people.map(p => p.id)).toEqual(['a']);
  });

  it('invites a new email; a fresh link for someone invited but not in yet; refuses someone with a password', async () => {
    const { svc, calls } = fake([person({ id: 'b', email: 'b@example.com' }), person({ id: 'c', email: 'c@example.com', hasPassword: true })]);
    const r = await handle('owner-token', { action: 'invite', email: ' New@Example.com ' }, svc, SITE);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ email: 'new@example.com' });
    expect((await handle('owner-token', { action: 'invite', email: 'B@example.com' }, svc, SITE)).status).toBe(200);
    expect((await handle('owner-token', { action: 'invite', email: 'c@example.com' }, svc, SITE)).status).toBe(409);
    expect((await handle('owner-token', { action: 'invite', email: 'not an email' }, svc, SITE)).status).toBe(400);
    expect(calls).toEqual([`invite new@example.com ${SITE}`, `magiclink b@example.com ${SITE}`]);
  });

  it('removes an account, never the owner', async () => {
    const { svc, calls } = fake([person({ id: OWNER, admin: true }), person({ id: 'a' })]);
    expect((await handle('owner-token', { action: 'remove', id: OWNER }, svc, SITE)).status).toBe(400);
    expect((await handle('owner-token', { action: 'remove', id: 'nobody' }, svc, SITE)).status).toBe(404);
    expect((await handle('owner-token', { action: 'remove', id: 'a' }, svc, SITE)).status).toBe(200);
    expect(calls).toEqual(['remove a']);
  });
});
