// Supabase Edge Function "google-login": signs a Google user in from the page itself (see handler.ts). Deployed with:
//   supabase functions deploy google-login --use-api --no-verify-jwt   (called before there is a session)
// AMZ_CHANNEL_ID (optional secret) overrides the channel; the default is AMZ · Acoustic Music Zone.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, type Services } from './handler.ts';

const SITES = ['https://amz-songbook.vercel.app', 'http://localhost:4173', 'http://localhost:4174'];
const url = Deno.env.get('SUPABASE_URL')!;
const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
const secret = (secretKeys ? (JSON.parse(secretKeys) as Record<string, string>).default : undefined) ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
const channel = Deno.env.get('AMZ_CHANNEL_ID') || 'UC6fjcHVORTWAQd_B2MMon8Q'; // AMZ · Acoustic Music Zone

const svc: Services = {
  async tokenInfo(googleToken) {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(googleToken)}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const i = await res.json() as { aud?: string; email?: string; email_verified?: string | boolean; scope?: string };
    return { aud: i.aud ?? '', email: i.email ?? '', emailVerified: String(i.email_verified) === 'true', scopes: (i.scope ?? '').split(' ') };
  },
  async findUser(email) {
    for (let page = 1; page < 50; page++) {
      const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      const u = data.users.find(x => (x.email ?? '').toLowerCase() === email);
      if (u) return { id: u.id };
      if (data.users.length < 1000) return null;
    }
    return null;
  },
  async subscribed(googleToken) {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/subscriptions?part=id&mine=true&forChannelId=${channel}&maxResults=1`,
      { headers: { authorization: `Bearer ${googleToken}` }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`YouTube answered ${res.status}.`);
    return (((await res.json()) as { items?: unknown[] }).items?.length ?? 0) > 0;
  },
  async createUser(email) {
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { via_google: true } });
    if (error || !data.user) throw error ?? new Error('Could not create the account.');
    return { id: data.user.id };
  },
  async signInToken(email) {
    const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email });
    if (error) throw error;
    return data.properties.hashed_token;
  },
};

Deno.serve(async req => {
  const origin = req.headers.get('origin') ?? '';
  const site = SITES.includes(origin) || /^https:\/\/amz-songbook-[a-z0-9-]+\.vercel\.app$/.test(origin) ? origin : SITES[0];
  const cors = { 'access-control-allow-origin': site, 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS', vary: 'origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return new Response('', { status: 405, headers: cors });
  let reply;
  try { reply = await handle(await req.json().catch(() => ({})), svc); }
  catch (e) { console.error(e); reply = { status: 502, body: { error: e instanceof Error ? e.message : 'Something went wrong.' } }; }
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { ...cors, 'content-type': 'application/json' } });
});
