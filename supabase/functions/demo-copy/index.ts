// Supabase Edge Function "demo-copy": copies the demo account's songs into the owner's Google account (see handler.ts).
// Deployed with:
//   supabase functions deploy demo-copy --use-api --no-verify-jwt   (the caller's token is checked in handler.ts)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, type Services } from './handler.ts';

const SITES = ['https://amz-songbook.vercel.app', 'http://localhost:4173', 'http://localhost:4174'];
const url = Deno.env.get('SUPABASE_URL')!;
const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
const secret = (secretKeys ? (JSON.parse(secretKeys) as Record<string, string>).default : undefined) ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

const must = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };

const svc: Services = {
  async caller(token) { const { data, error } = await db.auth.getUser(token); return error || !data.user ? null : { id: data.user.id, email: data.user.email ?? '' }; },
  async userId(email) {
    for (let page = 1; page < 50; page++) {
      const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      const u = data.users.find(x => (x.email ?? '').toLowerCase() === email);
      if (u) return u.id;
      if (data.users.length < 1000) return null;
    }
    return null;
  },
  async songs(user) { return must(await db.from('songs').select('slug, meta, cho, parts, deleted, art, updated_at').eq('user_id', user)) ?? []; },
  async takes(user) { return must(await db.from('takes').select('slug, takes, deleted, updated_at').eq('user_id', user)) ?? []; },
  async playlists(user) { return must(await db.from('playlists').select('list, updated_at').eq('user_id', user).maybeSingle()); },
  async saveSongs(user, rows) {
    for (let i = 0; i < rows.length; i += 50) must(await db.from('songs').upsert(rows.slice(i, i + 50).map(r => ({ ...r, user_id: user }))));
  },
  async saveTakes(user, rows) { must(await db.from('takes').upsert(rows.map(r => ({ ...r, user_id: user })))); },
  async savePlaylists(user, list) { must(await db.from('playlists').upsert({ user_id: user, list })); },
  async copyArt(from, to, slug) {
    const { data, error } = await db.storage.from('artwork').download(`${from}/${slug}.img`);
    if (error || !data) return false;
    must(await db.storage.from('artwork').upload(`${to}/${slug}.img`, data, { contentType: data.type || 'image/jpeg', upsert: true }));
    return true;
  },
};

Deno.serve(async req => {
  const origin = req.headers.get('origin') ?? '';
  const site = SITES.includes(origin) ? origin : SITES[0];
  const cors = { 'access-control-allow-origin': site, 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS', vary: 'origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return new Response('', { status: 405, headers: cors });
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null;
  let reply;
  try { reply = await handle(token, svc); }
  catch (e) { console.error(e); reply = { status: 500, body: { error: e instanceof Error ? e.message : 'Something went wrong.' } }; }
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { ...cors, 'content-type': 'application/json' } });
});
