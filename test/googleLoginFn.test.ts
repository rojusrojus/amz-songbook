import { describe, expect, it } from 'vitest';
import { GOOGLE_CLIENT_ID, YOUTUBE_READONLY, handle, type Services, type TokenInfo } from '../supabase/functions/google-login/handler';

function svc(o: { info?: Partial<TokenInfo> | null; exists?: boolean; subscribed?: boolean } = {}) {
  const created: string[] = [];
  const s: Services = {
    tokenInfo: async t => (t !== 'gtoken' || o.info === null ? null : { aud: GOOGLE_CLIENT_ID, email: 'Fan@Example.com', emailVerified: true, scopes: ['openid', YOUTUBE_READONLY], ...o.info }),
    findUser: async () => (o.exists ? { id: 'u1' } : null),
    subscribed: async () => !!o.subscribed,
    createUser: async email => { created.push(email); return { id: 'u2' }; },
    signInToken: async email => `hash-for-${email}`,
  };
  return { s, created };
}

describe('google-login function (Google sign-in without the Supabase address)', () => {
  it('needs a Google token made for this app', async () => {
    expect((await handle({}, svc().s)).status).toBe(400);
    expect((await handle({ googleToken: 'gtoken' }, svc({ info: null }).s)).status).toBe(401);
    expect((await handle({ googleToken: 'gtoken' }, svc({ info: { aud: 'another-app.apps.googleusercontent.com' }, exists: true }).s)).status).toBe(401);
    expect((await handle({ googleToken: 'gtoken' }, svc({ info: { emailVerified: false }, exists: true }).s)).status).toBe(401);
  });
  it('an existing account signs in', async () => {
    const { s, created } = svc({ exists: true });
    expect((await handle({ googleToken: 'gtoken' }, s)).body).toEqual({ ok: true, email: 'fan@example.com', tokenHash: 'hash-for-fan@example.com' });
    expect(created).toEqual([]);
  });
  it('a new subscriber gets an account', async () => {
    const { s, created } = svc({ subscribed: true });
    expect((await handle({ googleToken: 'gtoken' }, s)).body).toMatchObject({ ok: true, tokenHash: 'hash-for-fan@example.com' });
    expect(created).toEqual(['fan@example.com']);
  });
  it('a new person who is not subscribed, or gave no YouTube permission, gets no account', async () => {
    const a = svc({ subscribed: false });
    expect((await handle({ googleToken: 'gtoken' }, a.s)).body).toEqual({ ok: false, reason: 'not-subscribed', email: 'fan@example.com' });
    const b = svc({ subscribed: true, info: { scopes: ['openid'] } });
    expect((await handle({ googleToken: 'gtoken' }, b.s)).body).toMatchObject({ reason: 'scope' });
    expect([...a.created, ...b.created]).toEqual([]);
  });
});
