// Supabase Edge Function "invite": the owner's invite list (see handler.ts). The secret key is the function's own
// (provided by Supabase to the function), never in the apps or the repo. Deployed with:
//   supabase functions deploy invite --use-api --no-verify-jwt   (the caller's token is checked in handler.ts)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, type Person, type Services } from './handler.ts';

const SITES = ['https://amz-songbook.vercel.app', 'http://localhost:4173', 'http://localhost:4174'];
const url = Deno.env.get('SUPABASE_URL')!;
const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
const secret = (secretKeys ? (JSON.parse(secretKeys) as Record<string, string>).default : undefined) ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

const svc: Services = {
  async caller(token) { const { data, error } = await db.auth.getUser(token); return error || !data.user ? null : { id: data.user.id }; },
  async isAdmin(id) { const { data } = await db.from('app_admins').select('user_id').eq('user_id', id).maybeSingle(); return !!data; },
  async listPeople() {
    const { data: admins } = await db.from('app_admins').select('user_id');
    const adminIds = new Set((admins ?? []).map(a => a.user_id as string));
    const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
    if (error) throw error;
    return data.users.map((u): Person => ({
      id: u.id, email: u.email ?? '', invitedAt: u.invited_at ?? u.created_at ?? null, lastSignIn: u.last_sign_in_at ?? null,
      hasPassword: !!u.user_metadata?.password_set, admin: adminIds.has(u.id),
    })).sort((a, b) => (b.invitedAt ?? '').localeCompare(a.invitedAt ?? ''));
  },
  async link(type, email, redirectTo) {
    const { data, error } = await db.auth.admin.generateLink({ type, email, options: { redirectTo } });
    if (error) throw error;
    // An invited person may use the songbook (see 20261210000000_subscriber_access.sql).
    if (data.user) { const m = await db.from('members').upsert({ user_id: data.user.id, via: 'invite', valid_until: null }); if (m.error) throw m.error; }
    return data.properties.action_link;
  },
  async removeAccount(id) {
    const { data: files } = await db.storage.from('artwork').list(id, { limit: 1000 });
    if (files?.length) await db.storage.from('artwork').remove(files.map(f => `${id}/${f.name}`));
    const { error } = await db.auth.admin.deleteUser(id); // songs, takes, playlists, settings and events go with it
    if (error) throw error;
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
  try { reply = await handle(token, await req.json().catch(() => ({})), svc, site); }
  catch (e) { console.error(e); reply = { status: 500, body: { error: e instanceof Error ? e.message : 'Something went wrong.' } }; }
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { ...cors, 'content-type': 'application/json' } });
});
