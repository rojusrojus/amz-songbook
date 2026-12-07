// Supabase Edge Function "chords": Find chords for the web app, any signed-in account (see handler.ts). Uses the same
// search and page reading as the Mac app (src/main/linkImport.ts). Deployed with:
//   supabase functions deploy chords --use-api --no-verify-jwt   (the caller's token is checked in handler.ts)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { fetchSheet, searchChords } from '../../../src/main/linkImport.ts';
import { handle, type Services } from './handler.ts';

const SITES = ['https://amz-songbook.vercel.app', 'http://localhost:4173', 'http://localhost:4174'];
const url = Deno.env.get('SUPABASE_URL')!;
const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
const secret = (secretKeys ? (JSON.parse(secretKeys) as Record<string, string>).default : undefined) ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

const svc: Services = {
  async caller(token) { const { data, error } = await db.auth.getUser(token); return error || !data.user ? null : { id: data.user.id }; },
  search: searchChords,
  sheet: fetchSheet,
};

Deno.serve(async req => {
  const origin = req.headers.get('origin') ?? '';
  // Vercel previews of this project may call it too (still a signed-in account only).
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
