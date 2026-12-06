// Accounts against the real project, with throwaway users only (created and deleted here; your own account is never
// touched): who is admin, the 500-song limit, the usage log (write-only), RLS between two users, and the invite
// function (refused for others; for an admin: invite link signs the new person in, list, new link, remove).
// Needs: `supabase login` on this Mac (the secret key is read for this run only). Run: npm run account:smoke
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url).pathname;
const env = Object.fromEntries(readFileSync(join(root, '.env.local'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const URL_ = env.VITE_SUPABASE_URL; const PUB = env.VITE_SUPABASE_PUBLISHABLE_KEY; const ref = new URL(URL_).hostname.split('.')[0];
const keysOut = execFileSync('supabase', ['projects', 'api-keys', `--remote=${ref}`, '--reveal'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const SECRET = JSON.parse(keysOut.slice(keysOut.indexOf('{'))).keys.find(k => k.type === 'secret').api_key;

const call = async (path, { key = SECRET, token = key, ...init } = {}) => {
  const r = await fetch(`${URL_}${path}`, { ...init, headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'https://amz-songbook.vercel.app', ...(init.headers ?? {}) } });
  const t = await r.text(); let body = null; try { body = t ? JSON.parse(t) : null; } catch { body = t; }
  return { status: r.status, body };
};
const ok = async (path, init) => { const r = await call(path, init); if (r.status >= 300) throw new Error(`${path}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

const stamp = Date.now();
const made = [];
async function newUser(tag) {
  const email = `amz-acct-smoke-${tag}-${stamp}@example.com`; const password = `Smoke-${Math.random().toString(36).slice(2)}`;
  const u = await ok('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { password_set: true } }) });
  made.push(u.id);
  const s = await ok('/auth/v1/token?grant_type=password', { key: PUB, method: 'POST', body: JSON.stringify({ email, password }) });
  return { id: u.id, email, token: s.access_token };
}
const as = (u, path, init = {}) => call(path, { key: PUB, token: u.token, ...init });
const song = slug => ({ slug, meta: { slug, title: slug, artist: 'Smoke' }, cho: '' });

try {
  const a = await newUser('a'); const b = await newUser('b');

  // Not an admin.
  assert.equal((await as(a, '/rest/v1/rpc/is_admin', { method: 'POST', body: '{}' })).body, false, 'a new account is not an admin');

  // RLS: b can't see a's song.
  assert.equal((await as(a, '/rest/v1/songs', { method: 'POST', body: JSON.stringify(song('mine')) })).status, 201);
  assert.deepEqual((await as(b, '/rest/v1/songs?select=slug')).body, [], 'another account sees none of my songs');

  // Usage log: write-only.
  assert.equal((await as(a, '/rest/v1/events', { method: 'POST', body: JSON.stringify([{ device: 'web', kind: 'click', what: 'Play', view: 'stage', ms: 12 }]) })).status, 201, 'a device can add usage rows');
  const read = await as(a, '/rest/v1/events?select=id');
  assert.ok(read.status >= 400 || (Array.isArray(read.body) && read.body.length === 0), 'nobody reads usage through the API');
  assert.equal((await as(a, '/rest/v1/events', { method: 'POST', body: JSON.stringify([{ user_id: b.id, device: 'web', kind: 'click', what: 'x' }]) })).status >= 400, true, 'no rows for someone else');

  // 500 songs: the 501st is refused; editing one is still fine; deleting one makes room.
  const many = Array.from({ length: 499 }, (_, i) => song(`s-${i}`));
  assert.equal((await as(a, '/rest/v1/songs', { method: 'POST', body: JSON.stringify(many) })).status, 201);
  const over = await as(a, '/rest/v1/songs', { method: 'POST', body: JSON.stringify(song('one-too-many')) });
  assert.ok(over.status >= 400 && /500 songs/.test(JSON.stringify(over.body)), `the 501st song is refused (${over.status})`);
  const edit = await as(a, '/rest/v1/songs?on_conflict=user_id,slug', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ ...song('s-1'), cho: 'edited' }) });
  assert.ok(edit.status < 300, `an edit (upsert) at the limit works (${JSON.stringify(edit.body)})`);
  assert.equal((await as(a, '/rest/v1/songs?slug=eq.s-2', { method: 'PATCH', body: JSON.stringify({ deleted: true }) })).status, 204);
  assert.equal((await as(a, '/rest/v1/songs', { method: 'POST', body: JSON.stringify(song('now-fits')) })).status, 201, 'deleting one makes room');
  console.log('limits, usage log, RLS: OK');

  // AMZ covers: everyone reads; only admins add and remove.
  const coverRow = { title: `Smoke Cover ${stamp}`, artist: 'Smoke', youtube_id: `Sm${String(stamp).slice(-9)}` };
  assert.equal((await as(a, '/rest/v1/covers', { method: 'POST', body: JSON.stringify(coverRow) })).status >= 400, true, 'a non-admin can’t add a cover');
  await ok('/rest/v1/app_admins', { method: 'POST', body: JSON.stringify({ user_id: b.id }) }); // b: a throwaway admin
  const added = await as(b, '/rest/v1/covers', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(coverRow) });
  assert.equal(added.status, 201, `an admin adds a cover (${JSON.stringify(added.body)})`);
  const coverId = added.body[0].id;
  assert.ok((await as(a, `/rest/v1/covers?id=eq.${coverId}&select=title`)).body.length === 1, 'every account sees it');
  await as(a, `/rest/v1/covers?id=eq.${coverId}`, { method: 'DELETE' });
  assert.ok((await as(b, `/rest/v1/covers?id=eq.${coverId}&select=id`)).body.length === 1, 'a non-admin can’t remove it');
  assert.equal((await as(b, `/rest/v1/covers?id=eq.${coverId}`, { method: 'DELETE' })).status, 204);
  assert.equal((await as(a, `/rest/v1/covers?id=eq.${coverId}&select=id`)).body.length, 0, 'an admin removes it');
  // A cover added before its video goes public: hidden from others until then.
  const soon = await as(b, '/rest/v1/covers', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify({ ...coverRow, publish_at: new Date(Date.now() + 86400000).toISOString() }) });
  assert.equal(soon.status, 201, JSON.stringify(soon.body));
  assert.equal((await as(a, `/rest/v1/covers?id=eq.${soon.body[0].id}&select=id`)).body.length, 0, 'not public yet: others don’t see it');
  assert.equal((await as(b, `/rest/v1/covers?id=eq.${soon.body[0].id}&select=id`)).body.length, 1, 'the owner does');
  await as(b, `/rest/v1/covers?id=eq.${soon.body[0].id}`, { method: 'DELETE' });
  console.log('AMZ covers: OK');

  // The invite function.
  const fn = (u, body) => call('/functions/v1/invite', { key: PUB, token: u.token, method: 'POST', body: JSON.stringify(body) });
  const refused = await fn(a, { action: 'list' });
  if (refused.status === 404) console.log('invite function: not deployed yet, skipped');
  else {
    assert.equal(refused.status, 403, 'a non-admin is refused');
    const invitee = `amz-acct-smoke-invitee-${stamp}@example.com`;
    const inv = await fn(b, { action: 'invite', email: invitee });
    assert.equal(inv.status, 200, JSON.stringify(inv.body));
    const listed = (await fn(b, { action: 'list' })).body.people.find(p => p.email === invitee);
    assert.ok(listed && !listed.hasPassword, 'the invitee is listed, not in yet');
    made.push(listed.id);
    assert.ok(!(await fn(b, { action: 'list' })).body.people.some(p => p.id === b.id), 'admins are not in the list');
    // Opening the link signs them in on the site (where the Welcome screen asks for a password).
    const go = await fetch(inv.body.link, { redirect: 'manual' });
    const to = go.headers.get('location') ?? '';
    assert.ok(to.startsWith('https://amz-songbook.vercel.app') && /access_token=/.test(to), 'the link lands on the site, signed in');
    assert.equal((await fn(b, { action: 'invite', email: invitee })).status, 200, 'a new link for someone not in yet');
    assert.equal((await fn(b, { action: 'remove', id: b.id })).status, 400, 'an admin can’t be removed');
    assert.equal((await fn(b, { action: 'remove', id: listed.id })).status, 200);
    assert.ok(!(await fn(b, { action: 'list' })).body.people.some(p => p.id === listed.id), 'removed');
    console.log('invite function: OK');
  }
} finally {
  for (const id of made) await call(`/auth/v1/admin/users/${id}`, { method: 'DELETE' }); // their rows go with them
}
console.log('account smoke: OK');
