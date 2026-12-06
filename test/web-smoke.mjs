// The web app (iPad, iPhone) against the real account, with a throwaway test user (created and deleted here; your own
// songs are never touched): first login by the emailed link, then a password is created, a song from the account appears, then with no internet the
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
const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, email_confirm: true }) }); // no password yet
const shots = process.env.SHOTS || '/tmp';
let server; let browser;
try {
  const now = new Date().toISOString();
  const meta = { slug: 'smoke-song', title: 'Smoke Song', artist: 'Test', bpm: 120, timeSignature: '4/4', tuning: 'E A D G B E', capo: 0, transpose: 0, simplify: false, chordsAreShapes: true, status: 'learning', language: 'English', spot: '', notes: '', key: '', barOverrides: {}, createdAt: now, updatedAt: now };
  await admin('/rest/v1/songs', { method: 'POST', body: JSON.stringify({ user_id: user.id, slug: 'smoke-song', meta, cho: '{time: 4/4}\n{x_bars: 1}\n{start_of_verse: Verse}\n| [G]one | [C]two |\n{end_of_verse}\n', parts: {}, art: { source: 'album', url: 'https://example.mzstatic.com/x.png', credit: 'Test art', type: 'image/png', index: 0, of: 1 } }) });
  // A 1×1 picture for its card, in the account's storage (as the upload from the Mac does).
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(`${URL_}/storage/v1/object/artwork/${user.id}/smoke-song.img`, { method: 'POST', headers: { apikey: SECRET, authorization: `Bearer ${SECRET}`, 'content-type': 'image/png' }, body: png });
  assert.ok(up.ok, `picture upload ${up.status}`);

  // WEB_URL=https://… tests the deployed site; otherwise this build, served here.
  if (!process.env.WEB_URL) {
    server = spawn('npx', ['vite', 'preview', '--config', 'vite.web.config.ts', '--port', '4173', '--strictPort'], { cwd: root, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:4173/'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  }

  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.error('page error:', e.message));
  const site = process.env.WEB_URL || 'http://localhost:4173/';
  // First login: the emailed link (made here, so no email is sent), then create the password.
  const link = await admin('/auth/v1/admin/generate_link', { method: 'POST', body: JSON.stringify({ type: 'magiclink', email, redirect_to: site }) });
  await page.goto(link.action_link ?? link.properties.action_link);
  await page.getByRole('heading', { name: 'Welcome' }).waitFor({ timeout: 15000 });
  await page.getByLabel('Create password').fill(pw1);
  await page.getByLabel('Repeat password').fill(pw1 + 'x');
  await page.getByRole('button', { name: /Save password/ }).click();
  await page.getByText('The two passwords are not the same.').waitFor();
  await page.getByLabel('Repeat password').fill(pw1);
  await page.getByRole('button', { name: /Save password/ }).click();
  await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor({ timeout: 15000 });
  await page.locator('.song-card', { hasText: 'Smoke Song' }).and(page.locator('.has-art')).waitFor({ timeout: 15000 });
  console.log('✓ web: first login by the emailed link asks for a password; the song and its picture are there');
  // Loop what you select on the stage: press and drag (mouse); touch and hold, then drag (iPad, real touch events).
  {
    const barBox = async (pg, r, i) => { const bb = await pg.locator(`[data-row="${r}"] [data-bar="${i}"]`).first().boundingBox(); return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }; };
    await page.locator('.song-card', { hasText: 'Smoke Song' }).getByRole('button', { name: '▶ Stage' }).click();
    await page.locator('[data-row="0"] [data-bar="1"]').first().waitFor();
    const p1 = await barBox(page, 0, 0), p2 = await barBox(page, 0, 1);
    await page.mouse.move(p1.x, p1.y); await page.mouse.down(); await page.mouse.move(p2.x, p2.y, { steps: 6 });
    assert.equal(await page.locator('.sel').count(), 2, 'mouse: two bars selected');
    await page.mouse.up(); await page.getByRole('button', { name: 'Stop looping' }).waitFor();
    await page.keyboard.press('Escape'); await page.keyboard.press('Space');
    const ipad = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, storageState: await ctx.storageState() });
    const p = await ipad.newPage(); await p.goto(page.url());
    await p.locator('.song-card', { hasText: 'Smoke Song' }).getByRole('button', { name: '▶ Stage' }).click();
    await p.locator('[data-row="0"] [data-bar="1"]').first().waitFor();
    assert.equal(await p.locator('.viewport').evaluate(e => getComputedStyle(e).touchAction), 'none', 'the stage keeps touch gestures');
    const cdp = await ipad.newCDPSession(p);
    const touch = (type, pt) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pt ? [pt] : [] });
    const q1 = await barBox(p, 0, 0), q2 = await barBox(p, 0, 1);
    await touch('touchStart', q1); await p.waitForTimeout(600);
    for (let k = 1; k <= 6; k++) await touch('touchMove', { x: q1.x + (q2.x - q1.x) * k / 6, y: q1.y });
    assert.equal(await p.locator('.sel').count(), 2, 'touch: two bars selected');
    await touch('touchEnd'); await p.getByRole('button', { name: 'Stop looping' }).waitFor();
    await p.waitForTimeout(150); // the click right after a selection is swallowed (50 ms); a person taps later
    await p.getByRole('button', { name: 'Stop looping' }).evaluate(b => b.click()); // ✕ ends the loop and stops playing
    await p.waitForFunction(() => document.querySelector('main.stage')?.getAttribute('data-phase') === 'stopped', null, { timeout: 5000 });
    // A quick swipe keeps gliding after the finger lifts (and a slow, stopped one doesn't).
    const ty = () => p.locator('.scroller').first().evaluate(e => new DOMMatrix(getComputedStyle(e).transform).m42);
    const vb = await p.locator('.viewport').boundingBox(); const cx = vb.x + vb.width / 2; const cy = vb.y + vb.height * 0.6;
    await touch('touchStart', { x: cx, y: cy });
    for (let k = 1; k <= 5; k++) { await touch('touchMove', { x: cx, y: cy - k * 30 }); await p.waitForTimeout(16); }
    await touch('touchEnd');
    const atLift = await ty(); await p.waitForTimeout(300); const later = await ty();
    assert.ok(later < atLift - 5, `the swipe glides on after lifting (${atLift.toFixed(0)} → ${later.toFixed(0)})`);
    await p.waitForTimeout(1500); const settled = await ty(); await p.waitForTimeout(300);
    assert.equal(Math.round(await ty()), Math.round(settled), 'and then comes to rest');
    await touch('touchStart', { x: cx, y: cy }); await touch('touchMove', { x: cx, y: cy - 40 }); await p.waitForTimeout(200); await touch('touchEnd');
    const held = await ty(); await p.waitForTimeout(300);
    assert.equal(Math.round(await ty()), Math.round(held), 'a finger that stopped before lifting does not glide');
    await ipad.close();
    await page.getByRole('button', { name: '← Library' }).click();
  }
  console.log('✓ web: bars selected on the stage loop (mouse drag; touch and hold, then drag); a swipe glides on after lifting');
  await page.getByRole('button', { name: 'Settings' }).click();
  page.once('dialog', d => void d.accept());
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Wrong email or password.').waitFor();
  await page.getByLabel('Password', { exact: true }).fill(pw1);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor({ timeout: 15000 });
  console.log('✓ web: signed out; a wrong password is refused; signed in with the new password, the song is back');

  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload(); await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor(); // now served by the service worker

  // No internet: the app opens, the song plays.
  await ctx.setOffline(true);
  assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), true, 'the service worker keeps the app');
  await page.reload();
  await page.locator('.song-card', { hasText: 'Smoke Song' }).waitFor({ timeout: 10000 });
  await page.locator('.song-card', { hasText: 'Smoke Song' }).getByRole('button', { name: '▶ Stage' }).click();
  await page.locator('[data-chord="G"]').first().waitFor();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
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
