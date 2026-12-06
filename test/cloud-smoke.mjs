// The Mac app and the account, end to end: a throwaway user (created and deleted here; your own songs are never
// touched) with one song in the account; the app (its own temporary songs folder) signs in, shows what linking does,
// links, and then changes go both ways. Needs `supabase login` (the secret key is read for this run only).
import { _electron as electron, chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url).pathname;
const env0 = Object.fromEntries(readFileSync(join(root, '.env.local'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const URL_ = env0.VITE_SUPABASE_URL; const ref = new URL(URL_).hostname.split('.')[0];
const keysOut = execFileSync('supabase', ['projects', 'api-keys', `--remote=${ref}`, '--reveal'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const SECRET = JSON.parse(keysOut.slice(keysOut.indexOf('{'))).keys.find(k => k.type === 'secret').api_key;
const admin = (path, init = {}) => fetch(`${URL_}${path}`, { ...init, headers: { apikey: SECRET, authorization: `Bearer ${SECRET}`, 'content-type': 'application/json', ...(init.headers ?? {}) } }).then(async r => { const t = await r.text(); if (!r.ok) throw new Error(`${path}: ${r.status} ${t}`); return t ? JSON.parse(t) : null; });
const until = async (f, what, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 300)); } };

const email = `amz-mac-smoke-${Date.now()}@example.com`; const password = `Smoke-${Math.random().toString(36).slice(2)}`;
const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
const data = mkdtempSync(join(tmpdir(), 'amz-cdata-')); const ud = mkdtempSync(join(tmpdir(), 'amz-cuser-'));
writeFileSync(join(ud, 'settings.json'), JSON.stringify({ sharePort: 4798, artwork: false }));
const env = { ...process.env, AMZ_DATA_DIR: data, AMZ_USER_DATA: ud };
let app; let server; let browser;
const launch = async () => { app = await electron.launch({ args: [join(root, 'out/main/index.js')], env, cwd: root }); const p = await app.firstWindow(); await p.getByRole('button', { name: 'Settings' }).waitFor(); return p; };
const row = async slug => (await admin(`/rest/v1/songs?user_id=eq.${user.id}&slug=eq.${slug}&select=*`))[0];
try {
  const now = new Date().toISOString();
  const meta = { slug: 'from-the-ipad', title: 'From The iPad', artist: 'Test', bpm: 100, timeSignature: '4/4', tuning: 'E A D G B E', capo: 0, transpose: 0, simplify: false, chordsAreShapes: true, status: 'learning', language: 'English', spot: '', notes: '', key: '', barOverrides: {}, createdAt: now, updatedAt: now };
  await admin('/rest/v1/songs', { method: 'POST', body: JSON.stringify({ user_id: user.id, slug: 'from-the-ipad', meta, cho: '{time: 4/4}\n{x_bars: 1}\n| [G]one | [C]two |\n', parts: {}, art: null }) });

  let page = await launch();
  const macSongs = readdirSync(join(data, 'songs')).filter(f => f.endsWith('.json') && !f.endsWith('.parts.json')).length;
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Account email').fill(email);
  await page.getByLabel('Account password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Wrong email or password.').waitFor();
  await page.getByLabel('Account password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const prev = page.getByRole('status', { name: 'Link preview' });
  await prev.waitFor({ timeout: 20000 });
  const text = await prev.innerText();
  assert.match(text, new RegExp(`Only on this Mac: ${macSongs}\\b`)); assert.match(text, /Only in the account: 1\b/); assert.match(text, /Different: 0\b/);
  console.log(`✓ mac: signed in (a wrong password refused); before linking it shows counts: ${macSongs} only here, 1 only in the account`);

  await page.getByRole('button', { name: 'Link this Mac' }).click();
  await page.getByRole('status', { name: 'Mac sync status' }).filter({ hasText: /Synced/ }).waitFor({ timeout: 30000 });
  assert.ok(readdirSync(data).some(f => f.startsWith('backup-before-sync-')), 'backup made before linking');
  const inAccount = await admin(`/rest/v1/songs?user_id=eq.${user.id}&deleted=eq.false&select=slug`);
  assert.equal(inAccount.length, macSongs + 1, 'the Mac songs went to the account');
  assert.match(readFileSync(join(data, 'songs/from-the-ipad.cho'), 'utf8'), /\[G\]one/);
  await page.getByRole('button', { name: /Library/ }).first().click();
  await page.getByRole('heading', { name: 'From The iPad', exact: true }).waitFor();
  console.log('✓ mac: linked (backup first): the Mac songs went up, the account song came down and is in the library');

  // A change on the iPad (the account) reaches the Mac's files.
  const r = await row('from-the-ipad');
  await admin(`/rest/v1/songs?user_id=eq.${user.id}&slug=eq.from-the-ipad`, { method: 'PATCH', body: JSON.stringify({ cho: r.cho.replace('[C]two', '[D]changed'), meta: { ...r.meta, status: 'ready' } }) });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await until(() => /\[D\]changed/.test(readFileSync(join(data, 'songs/from-the-ipad.cho'), 'utf8')), 'the iPad change in the Mac file');
  console.log('✓ mac: a change made on the iPad lands in the songs folder');

  // A change on the Mac reaches the account (on its own, shortly after).
  await page.getByRole('button', { name: /Library/ }).first().click();
  await page.getByLabel('Status of From The iPad').selectOption('learning');
  await until(async () => (await row('from-the-ipad')).meta.status === 'learning', 'the Mac change in the account');
  // And an edit by hand in the folder too (picked up by the next sync).
  writeFileSync(join(data, 'songs/from-the-ipad.cho'), '{time: 4/4}\n{x_bars: 1}\n| [Em]by hand |\n');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await until(async () => /\[Em\]by hand/.test((await row('from-the-ipad')).cho), 'the hand edit in the account');
  console.log('✓ mac: changes made in the app, and by hand in the folder, reach the account');

  // Lead/follow over the account (step 4): the Mac leads, the web app (as on the iPad) follows; then the other way.
  server = spawn('npx', ['vite', 'preview', '--config', 'vite.web.config.ts', '--port', '4174', '--strictPort'], { cwd: root, stdio: 'ignore' });
  await until(async () => { try { await fetch('http://localhost:4174/'); return true; } catch { return false; } }, 'web preview');
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const web = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  await web.goto('http://localhost:4174/');
  await web.getByLabel('Email').fill(email); await web.getByLabel('Password', { exact: true }).fill(password);
  await web.getByRole('button', { name: 'Sign in' }).click();
  const song = 'River Lights';
  await web.locator('.song-card', { hasText: song }).getByRole('button', { name: '▶ Stage' }).click({ timeout: 20000 });
  await web.getByLabel('Sync').selectOption('follow');
  await web.getByText('waiting for a leader…').waitFor();
  await page.getByRole('button', { name: /Library/ }).first().click();
  await page.locator('.song-card', { hasText: song }).getByRole('button', { name: '▶ Stage' }).click();
  await page.waitForTimeout(3000); // the Mac has measured its clock against the server's
  await page.getByLabel('Sync').selectOption('lead');
  const gap = async (leader, follower) => {
    const diffs = [];
    for (let i = 0; i < 10; i++) {
      const [x, y] = i % 2 ? [follower, leader] : [leader, follower];
      const bx = Number(await x.locator('main.stage').getAttribute('data-beat')); const by = Number(await y.locator('main.stage').getAttribute('data-beat'));
      diffs.push(i % 2 ? bx - by : by - bx); await leader.waitForTimeout(150);
    }
    return diffs.reduce((a, b) => a + b, 0) / diffs.length;
  };
  const bpm = async p => Number(await p.locator('main.stage').getAttribute('data-bpm') ?? 72) || 72;
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await web.locator('main.stage[data-phase="playing"]').waitFor({ timeout: 10000 });
  await page.waitForTimeout(2000);
  const d1 = await gap(page, web); const ms1 = d1 / (await bpm(page)) * 60000;
  assert.ok(Math.abs(ms1) < 60, `web follows the Mac within 60 ms (${ms1.toFixed(0)} ms)`);
  await page.mouse.move(300, 300); await page.mouse.move(320, 310);
  await page.getByRole('button', { name: 'Pause' }).click();
  await web.locator('main.stage[data-phase="stopped"]').waitFor({ timeout: 8000 });
  console.log(`✓ lead/follow over the account: the Mac leads, the web app follows (follower − leader ${ms1.toFixed(0)} ms), and stops with it`);
  await page.getByLabel('Sync').selectOption('follow');
  await web.getByLabel('Sync').selectOption('lead');
  await web.getByRole('button', { name: 'Play', exact: true }).click();
  await page.locator('main.stage[data-phase="playing"]').waitFor({ timeout: 10000 });
  await web.waitForTimeout(2000);
  const d2 = await gap(web, page); const ms2 = d2 / (await bpm(web)) * 60000;
  assert.ok(Math.abs(ms2) < 60, `the Mac follows the web app within 60 ms (${ms2.toFixed(0)} ms)`);
  await web.mouse.move(300, 300); await web.mouse.move(320, 310);
  await web.getByRole('button', { name: 'Pause' }).click();
  await page.locator('main.stage[data-phase="stopped"]').waitFor({ timeout: 8000 });
  await page.getByLabel('Sync').selectOption('off');
  await page.getByRole('button', { name: /Library/ }).first().click();
  console.log(`✓ lead/follow over the account: the web app leads, the Mac follows (follower − leader ${ms2.toFixed(0)} ms), and stops with it`);

  // Still linked after a restart.
  await app.close(); page = await launch();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('status', { name: 'Mac sync status' }).filter({ hasText: /Synced/ }).waitFor({ timeout: 20000 });
  page.once('dialog', d => void d.accept());
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Account email').waitFor();
  assert.ok(readdirSync(join(data, 'songs')).some(f => f === 'from-the-ipad.json'), 'songs stay after signing out');
  console.log('✓ mac: still linked after a restart; sign out stops syncing and keeps the songs');
  console.log('CLOUD SMOKE OK');
} finally {
  await app?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined); server?.kill();
  await admin(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
}
