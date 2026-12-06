// One-time copy of the Mac library (~/AMZ-Songbook) into the account: songs (sheet, parts, details), takes, playlists,
// shared settings and card pictures. Safe to run again (rows are updated, not duplicated). Prints counts only, never
// lyrics. Uses the project's secret key (read from the Supabase CLI for this run; never stored or shipped).
//   npm run cloud:upload -- you@example.com
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readChoice } from '../src/main/artwork';
import { SettingsFile, Store, defaultDataDir } from '../src/main/storage';

const email = process.argv[2];
if (!email) throw new Error('Usage: npm run cloud:upload -- <account email>');
const root = process.cwd(); // run from the app folder (npm run)
const env = Object.fromEntries(readFileSync(join(root, '.env.local'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const URL_ = env.VITE_SUPABASE_URL; const ref = new URL(URL_).hostname.split('.')[0];
const out = execFileSync('supabase', ['projects', 'api-keys', `--remote=${ref}`, '--reveal'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const SECRET: string = JSON.parse(out.slice(out.indexOf('{'))).keys.find((k: { type: string }) => k.type === 'secret').api_key;
const headers = { apikey: SECRET, authorization: `Bearer ${SECRET}` };
async function call(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}${path}`, { ...init, headers: { ...headers, 'content-type': 'application/json', ...(init.headers as Record<string, string> ?? {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`${path}: ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
const upsert = (table: string, rows: unknown[], onConflict: string) =>
  call(`/rest/v1/${table}?on_conflict=${onConflict}`, { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });

const users = (await call('/auth/v1/admin/users?per_page=200')).users as { id: string; email: string }[];
const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
if (!user) throw new Error(`No account for ${email}`);

const settingsPath = join(homedir(), 'Library/Application Support/AMZ Songbook/settings.json');
const settings = new SettingsFile(settingsPath).read();
const dataDir = settings.dataDir || defaultDataDir();
const store = new Store(dataDir);

const songs = store.listSongs();
let parts = 0; let pics = 0; let noPic = 0; let takes = 0;
const songRows = songs.map(s => {
  const full = store.getSong(s.meta.slug);
  if (Object.keys(full.parts).length) parts++;
  const choice = readChoice(dataDir, s.meta.slug);
  return { user_id: user.id, slug: s.meta.slug, meta: full.meta, cho: full.cho, parts: full.parts, deleted: false, art: choice };
});
await upsert('songs', songRows, 'user_id,slug');

const takeRows = songs.map(s => ({ slug: s.meta.slug, takes: store.listTakes(s.meta.slug) })).filter(t => t.takes.length)
  .map(t => { takes += t.takes.length; return { user_id: user.id, slug: t.slug, takes: t.takes, deleted: false }; });
if (takeRows.length) await upsert('takes', takeRows, 'user_id,slug');

const playlists = store.listPlaylists();
await upsert('playlists', [{ user_id: user.id, list: playlists }], 'user_id');

const { dataDir: _d, share: _s, sharePort: _p, ...shared } = settings;
await upsert('settings', [{ user_id: user.id, data: shared }], 'user_id');

for (const s of songs) {
  const choice = readChoice(dataDir, s.meta.slug); const img = join(dataDir, 'art', `${s.meta.slug}.img`);
  if (choice?.none) { noPic++; continue; }
  if (!choice || !existsSync(img)) continue;
  const r = await fetch(`${URL_}/storage/v1/object/artwork/${user.id}/${s.meta.slug}.img`, {
    method: 'POST', headers: { ...headers, 'content-type': choice.type ?? 'image/jpeg', 'x-upsert': 'true' }, body: readFileSync(img),
  });
  if (!r.ok) throw new Error(`picture for ${s.meta.slug}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  pics++;
}

console.log(`Uploaded to ${email}: ${songs.length} songs (${parts} with other instruments), ${takes} takes in ${takeRows.length} songs, ${playlists.length} playlists, settings, ${pics} pictures (${noPic} songs set to no picture).`);
