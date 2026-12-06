// The web app (iPad, iPhone) against the real account, with a throwaway test user (created and deleted here; your own
// songs are never touched): sign in with an emailed code, a song from the account appears, then with no internet the
// app still opens, plays the song and keeps an edit, which reaches the account once back online.
// Needs: `supabase login` on this Mac (the secret key is read for this run only), Google Chrome, `npm run web:build`.
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url).pathname;
const env = Object.fromEntries(readFileSync(join(root, '.env.local'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const URL_ = env.VITE_SUPABASE_URL; const ref = new URL(URL_).hostname.split('.')[0];
const keysOut = execFileSync('supabase', ['projects', 'api-keys', `--remote=${ref}`, '--reveal'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const SECRET = JSON.parse(keysOut.slice(keysOut.indexOf('{'))).keys.find(k => k.type === 'secret').api_key;
const admin = (path, init = {}) => fetch(`${URL_}${path}`, { ...init, headers: { apikey: SECRET, authorization: `Bearer ${SECRET}`, 'content-type': 'application/json', ...(init.headers ?? {}) } }).then(async r => { const t = await r.text(); if (!r.ok) throw new Error(`${path}: ${r.status} ${t}`); return t ? JSON.parse(t) : null; });

const email = `amz-web-smoke-${Date.now()}@example.com`;
const pw1 = `Smoke-${Math.random().toString(36).slice(2)}-1`; const pw2 = `Smoke-${Math.random().toString(36).slice(2)}-2`;
const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: pw1, email_confirm: true }) });
const shots = process.env.SHOTS || '/tmp';
let server; let browser;
try {
  const now = new Date().toISOString();
  const meta = { slug: 'smoke-song', title: 'Smoke Song', artist: 'Test', bpm: 120, timeSignature: '4/4', tuning: 'E A D G B E', capo: 0, transpose: 0, simplify: false, chordsAreShapes: true, status: 'learning', language: 'English', spot: '', notes: '', key: '', barOverrides: {}, createdAt: now, updatedAt: now };
  await admin('/rest/v1/songs', { method: 'POST', body: JSON.stringify({ user_id: user.id, slug: 'smoke-song', meta, cho: '{time: 4/4}\n{x_bars: 1}\n{start_of_verse: Verse}\n| [G]one | [C]two |\n{end_of_verse}\n', parts: {} }) });

  // WEB_URL=https://… tests the deployed site; otherwise this build, served here.
  if (!process.env.WEB_URL) {
    server = spawn('npx', ['vite', 'preview', '--config', 'vite.web.config.ts', '--port', '4173', '--strictPort'], { cwd: root, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:4173/'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  }

  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto(process.env.WEB_URL || 'http://localhost:4173/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Wrong email or password.').waitFor();
  await page.getByLabel('Password', { exact: true }).fill(pw1);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor({ timeout: 15000 });
  console.log('✓ web: a wrong password is refused; signed in, the song on the account is on this device');

  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload(); await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor(); // now served by the service worker

  // No internet: the app opens, the song plays.
  await ctx.setOffline(true);
  assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), true, 'the service worker keeps the app');
  await page.reload();
  await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor({ timeout: 10000 });
  await page.locator('.song-card', { hasText: 'Smoke Song' }).getByRole('button', { name: '▶ Stage' }).click();
  await page.locator('[data-chord="G"]').first().waitFor();
  await page.screenshot({ path: join(shots, 'amz-web-offline-stage.png') });
  await page.getByRole('button', { name: '← Library' }).click();
  // An edit with no internet: kept on the device, waiting.
  await page.getByLabel('Status of Smoke Song').selectOption('ready');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('status', { name: 'Sync status' }).filter({ hasText: /Offline.*1 change waiting/ }).waitFor({ timeout: 10000 });
  console.log('✓ web: with no internet the app opens and plays the song; an edit waits on the device');

  // Back online: the edit reaches the account.
  await ctx.setOffline(false);
  await page.getByRole('button', { name: 'Sync now' }).click();
  let status = '';
  for (let i = 0; i < 40 && status !== 'ready'; i++) {
    await new Promise(r => setTimeout(r, 250));
    const rows = await admin(`/rest/v1/songs?user_id=eq.${user.id}&slug=eq.smoke-song&select=meta`);
    status = rows[0]?.meta?.status;
  }
  assert.equal(status, 'ready', 'the offline edit reached the account');
  await page.getByRole('status', { name: 'Sync status' }).filter({ hasText: /Synced/ }).waitFor();
  console.log('✓ web: back online, the edit reached the account');
  // A new password; sign out (the device forgets the songs), sign in with it: the songs come back.
  await page.getByLabel('New password').fill(pw2);
  await page.getByRole('button', { name: 'Set password' }).click();
  await page.getByRole('status', { name: 'Password status' }).filter({ hasText: 'Password saved' }).waitFor();
  page.once('dialog', d => void d.accept());
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Password', { exact: true }).waitFor();
  await page.getByLabel('Password', { exact: true }).fill(pw2);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor({ timeout: 15000 });
  console.log('✓ web: a new password set in Settings; signed out and back in with it, the songs come back');
  console.log('WEB SMOKE OK');
} finally {
  await browser?.close();
  server?.kill();
  await admin(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' }); // its rows go with it
}
