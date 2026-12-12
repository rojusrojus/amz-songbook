// Supabase Edge Function "subscriber": lets subscribers of the AMZ YouTube channel in (see handler.ts). Deployed with:
//   supabase functions deploy subscriber --use-api --no-verify-jwt   (the caller's token is checked in handler.ts)
// AMZ_CHANNEL_ID (optional secret) overrides the channel; the default is AMZ · Acoustic Music Zone.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, type Services } from './handler.ts';
const GOOGLE_CLIENT_ID = '549064105244-9d5d30bkoqbegsf975em03dkm7igjkjh.apps.googleusercontent.com';

const SITES = ['https://amz-songbook.vercel.app', 'http://localhost:4173', 'http://localhost:4174'];
const url = Deno.env.get('SUPABASE_URL')!;
const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
const secret = (secretKeys ? (JSON.parse(secretKeys) as Record<string, string>).default : undefined) ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
const YT = 'https://www.googleapis.com/youtube/v3';
let channel = Deno.env.get('AMZ_CHANNEL_ID') || 'UC6fjcHVORTWAQd_B2MMon8Q'; // AMZ · Acoustic Music Zone

async function google<T>(path: string, googleToken: string): Promise<T> {
  const res = await fetch(path, { headers: { authorization: `Bearer ${googleToken}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}.`);
  return await res.json() as T;
}

const svc: Services = {
  async caller(token) { const { data, error } = await db.auth.getUser(token); return error || !data.user ? null : { id: data.user.id, email: data.user.email ?? '' }; },
  async isAdmin(id) { const { data } = await db.from('app_admins').select('user_id').eq('user_id', id).maybeSingle(); return !!data; },
  async member(id) {
    const { data } = await db.from('members').select('via, valid_until').eq('user_id', id).maybeSingle();
    return data ? { via: data.via, validUntil: data.valid_until } : null;
  },
  async googleAccount(googleToken) {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(googleToken)}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const info = await res.json() as { aud?: string; email?: string; scope?: string; email_verified?: string | boolean };
    // Only tokens made for this app's own Google client (see google-login/handler.ts).
    if (info.aud !== GOOGLE_CLIENT_ID || !info.email || String(info.email_verified) !== 'true') return null;
    return { email: info.email, youtube: (info.scope ?? '').split(' ').some(s => s === 'https://www.googleapis.com/auth/youtube.readonly' || s === 'https://www.googleapis.com/auth/youtube') };
  },
  async channelId(googleToken) {
    if (channel) return channel;
    // Our covers are our own videos: the channel that uploaded the first one is ours.
    const { data } = await db.from('covers').select('youtube_id').order('created_at').limit(1).maybeSingle();
    if (!data) throw new Error('The AMZ channel is not set up yet.');
    const v = await google<{ items?: { snippet?: { channelId?: string } }[] }>(`${YT}/videos?part=snippet&id=${data.youtube_id}`, googleToken);
    const id = v.items?.[0]?.snippet?.channelId;
    if (!id) throw new Error('The AMZ channel could not be found.');
    return (channel = id);
  },
  async subscribed(googleToken, channelId) {
    const r = await google<{ items?: unknown[] }>(`${YT}/subscriptions?part=id&mine=true&forChannelId=${encodeURIComponent(channelId)}&maxResults=1`, googleToken);
    return (r.items?.length ?? 0) > 0;
  },
  async saveSubscriber(id, validUntil) {
    const { error } = await db.from('members').upsert({ user_id: id, via: 'subscriber', checked_at: new Date().toISOString(), valid_until: validUntil.toISOString() });
    if (error) throw error;
  },
  now: () => new Date(),
};

Deno.serve(async req => {
  const origin = req.headers.get('origin') ?? '';
  const site = SITES.includes(origin) || /^https:\/\/amz-songbook-[a-z0-9-]+\.vercel\.app$/.test(origin) ? origin : SITES[0];
  const cors = { 'access-control-allow-origin': site, 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS', vary: 'origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return new Response('', { status: 405, headers: cors });
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null;
  let reply;
  try { reply = await handle(token, await req.json().catch(() => ({})), svc); }
  catch (e) { console.error(e); reply = { status: 502, body: { error: e instanceof Error ? e.message : 'Something went wrong.' } }; }
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { ...cors, 'content-type': 'application/json' } });
});
