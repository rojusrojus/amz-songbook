// Small screens: opens the web app at iPad and iPhone sizes (throwaway user, one made-up song), takes screenshots of
// the library, stage, editor and settings, and lists anything that sticks out past the right edge of the screen.
// Needs: `supabase login`, Google Chrome, `npm run web:build`. Run: npm run layout:check  (SHOTS=<folder> for the pictures)
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const env = Object.fromEntries(readFileSync(join(root, '.env.local'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const URL_ = env.VITE_SUPABASE_URL; const ref = new URL(URL_).hostname.split('.')[0];
const keysOut = execFileSync('supabase', ['projects', 'api-keys', `--remote=${ref}`, '--reveal'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const SECRET = JSON.parse(keysOut.slice(keysOut.indexOf('{'))).keys.find(k => k.type === 'secret').api_key;
const admin = (path, init = {}) => fetch(`${URL_}${path}`, { ...init, headers: { apikey: SECRET, authorization: `Bearer ${SECRET}`, 'content-type': 'application/json', ...(init.headers ?? {}) } }).then(async r => { const t = await r.text(); if (!r.ok) throw new Error(`${path}: ${r.status} ${t}`); return t ? JSON.parse(t) : null; });

const SIZES = [
  { name: 'ipad-portrait', width: 768, height: 1024 },
  { name: 'ipad-landscape', width: 1024, height: 768 },
  { name: 'iphone', width: 390, height: 844 },
];
const shots = process.env.SHOTS || '/tmp/amz-layout'; mkdirSync(shots, { recursive: true });
const email = `amz-layout-${Date.now()}@example.com`; const password = `Layout-${Math.random().toString(36).slice(2)}`;
const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { password_set: true } }) });
let server; let browser;
try {
  const now = new Date().toISOString();
  const meta = { slug: 'layout-song', title: 'A Rather Long Song Title For Testing', artist: 'The Test Band', bpm: 96, timeSignature: '4/4', tuning: 'E A D G B E', capo: 2, transpose: 0, simplify: false, chordsAreShapes: true, status: 'learning', language: 'English', spot: '', notes: '', key: 'G', barOverrides: {}, createdAt: now, updatedAt: now };
  const cho = '{time: 4/4}\n{start_of_verse: Verse 1}\n| [G]walking down the | [Em]river road at | [C]night and the | [D]lights are low |\n| [G]every little | [Em]thing I know is | [C]gone | [D] |\n{end_of_verse}\n{start_of_chorus: Chorus}\n| [C]sing it | [G]loud | [D]sing it | [Em]slow |\n{end_of_chorus}\n';
  await admin('/rest/v1/songs', { method: 'POST', body: JSON.stringify({ user_id: user.id, slug: 'layout-song', meta, cho, parts: {} }) });
  server = spawn('npx', ['vite', 'preview', '--config', 'vite.web.config.ts', '--port', '4173', '--strictPort'], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:4173/'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const size of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: true, isMobile: size.width < 1100, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    // AMZ covers: a made-up list served to this page only (the real list is not touched).
    await page.route(/\/rest\/v1\/covers/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
      { id: 'c1', title: 'A Rather Long Song Title For Testing', artist: 'The Test Band', youtube_id: 'aaaaaaaaaaa', released_on: '2026-12-01' },
      { id: 'c2', title: 'Another Cover', artist: 'Someone Else', youtube_id: 'bbbbbbbbbbb', released_on: '2026-11-20' }]) }));
    await page.goto('http://localhost:4173/');
    await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    const card = page.locator('.song-card', { hasText: 'A Rather Long' });
    await card.waitFor({ timeout: 20000 });
    const overflow = () => page.evaluate(() => {
      const W = document.documentElement.clientWidth; const out = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect(); if (!r.width || r.right <= W + 1) continue;
        // Inside something that scrolls sideways on purpose: fine.
        let p = el.parentElement, scrolls = false; while (p) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) { scrolls = true; break; } p = p.parentElement; }
        if (scrolls) continue;
        if (el.parentElement && el.parentElement.getBoundingClientRect().right > W + 1) continue; // report the outermost only
        out.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} right=${Math.round(r.right)} (screen ${W})`);
      }
      return out.slice(0, 12);
    });
    const report = async view => { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${size.name}-${view}.png`) }); const o = await overflow(); console.log(`${size.name} ${view}: ${o.length ? '\n  ' + o.join('\n  ') : 'fits'}`); };
    await report('library');
    await page.getByRole('button', { name: '▶ AMZ covers' }).click();
    await page.locator('.cover-card').first().waitFor();
    await report('covers');
    await page.getByRole('button', { name: 'All songs' }).click(); await card.waitFor();
    await card.getByRole('button', { name: '▶ Stage' }).click();
    await page.locator('[data-row="0"]').first().waitFor();
    await report('stage');
    console.log(`stage AMZ cover link: ${await page.getByRole('button', { name: '▶ AMZ cover' }).count() ? 'shown' : 'MISSING'}`);
    if (size.name === 'ipad-landscape') { // ‹ › on the chord diagram: another shape, and back
      const svg = () => page.locator('.chord-panel .shape-cycle svg').first().innerHTML();
      const before = await svg();
      await page.getByRole('button', { name: /^Next G shape/ }).click(); await page.waitForTimeout(300);
      const after = await svg();
      await page.getByRole('button', { name: /^Previous G shape/ }).click(); await page.waitForTimeout(300);
      console.log(`chord arrows: ${before !== after && (await svg()) === before ? 'next shows another shape, previous goes back' : 'NOT WORKING'}`);
    }
    await page.getByRole('button', { name: /Library/ }).first().click(); await card.waitFor();
    await card.getByRole('button', { name: /Edit/ }).first().click().catch(() => undefined);
    await page.waitForTimeout(600); await report('edit');
    await page.goto('http://localhost:4173/#settings').catch(() => undefined);
    await ctx.close();
  }
} finally {
  await browser?.close(); server?.kill();
  await admin(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
}
