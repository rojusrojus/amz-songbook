// End-to-end smoke test of the built app (npm run smoke). Uses a temporary songs folder.
import { _electron as electron } from 'playwright-core';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url).pathname;
const data = mkdtempSync(join(tmpdir(), 'amz-data-'));
const user = mkdtempSync(join(tmpdir(), 'amz-user-'));
const shots = process.env.SHOTS || tmpdir();
const env = { ...process.env, AMZ_DATA_DIR: data, AMZ_USER_DATA: user };
// Its own share port, so a running copy of the app (sharing on 4747) doesn't get in the way.
writeFileSync(join(user, 'settings.json'), JSON.stringify({ sharePort: 4799 }));
const errors = [];

async function launch() {
  const app = await electron.launch({ args: [join(root, 'out/main/index.js')], env, cwd: root });
  const page = await app.firstWindow();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize?.({ width: 1280, height: 820 }).catch(() => {});
  return { app, page };
}

let { app, page } = await launch();
await page.getByText('River Lights (AMZ demo)').waitFor();
for (const t of ['Creep', 'Let Down', 'How Low', 'Between the Bars']) await page.getByRole('heading', { name: t, exact: true }).waitFor();
await page.screenshot({ path: join(shots, 'amz-library.png') });
console.log('✓ library with seed songs');

// Paste import
await page.getByRole('button', { name: '+ New song' }).click();
// Save without a title: the message is visible at the top and the title field gets the cursor.
await page.getByRole('button', { name: 'Save' }).click();
await page.getByRole('alert').filter({ hasText: 'Give the song a title' }).waitFor();
assert.equal(await page.evaluate(() => document.activeElement?.closest('label')?.textContent?.startsWith('Title')), true);
await page.getByLabel('Paste a chord sheet').fill(readFileSync(join(root, 'test/fixtures/ug-style.txt'), 'utf8'));
await page.getByRole('button', { name: 'Convert to ChordPro' }).click();
await page.getByText(/Imported 4 sections/).waitFor();
assert.equal(await page.getByLabel('Tuning, low to high').inputValue(), 'D A D F# B E');
await page.getByRole('button', { name: 'Save' }).click();
await page.getByText('Saved “Paper Lanterns”.').waitFor();
assert.ok(existsSync(join(data, 'songs/paper-lanterns-the-test-band.cho')), 'cho saved');
assert.match(readFileSync(join(data, 'songs/paper-lanterns-the-test-band.cho'), 'utf8'), /\[Am\]Paper lanterns \[G\]over water/);
await page.screenshot({ path: join(shots, 'amz-edit.png') });
console.log('✓ paste import saved as ChordPro');

// Stage: pedal keys advance lines
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: '▶ Stage' }).click();
const current = () => page.locator('.stage-line.current').innerText();
const first = await current();
await page.keyboard.press('ArrowRight'); await page.waitForTimeout(100);
const second = await current();
await page.keyboard.press('PageDown'); await page.waitForTimeout(100);
const third = await current();
assert.notEqual(first, second); assert.notEqual(second, third);
await page.keyboard.press('PageUp'); await page.waitForTimeout(100);
assert.equal(await current(), second);
console.log('✓ arrow and page-turner keys move lines');

// Metronome: on by default, M and the button mute it
assert.equal(await page.getByRole('button', { name: /Metronome/ }).getAttribute('aria-pressed'), 'true');
await page.keyboard.press('m');
assert.equal(await page.getByRole('button', { name: /Metronome/ }).getAttribute('aria-pressed'), 'false');
await page.getByRole('button', { name: /Metronome/ }).click();
assert.equal(await page.getByRole('button', { name: /Metronome/ }).getAttribute('aria-pressed'), 'true');
console.log('✓ metronome mute (M key and button)');

// Transpose on stage (in More)
await page.getByRole('button', { name: /^More/ }).click();
const chordBefore = await page.locator('.stage-line.current .chord').first().innerText();
await page.getByRole('button', { name: 'Transpose up' }).click();
await page.getByRole('button', { name: 'Transpose up' }).click();
const chordAfter = await page.locator('.stage-line.current .chord').first().innerText();
assert.notEqual(chordBefore.trim(), chordAfter.trim());
await page.getByRole('button', { name: 'Transpose down' }).click();
await page.getByRole('button', { name: 'Transpose down' }).click();
console.log(`✓ transpose ${chordBefore.trim()} → ${chordAfter.trim()} and back`);

// Play with tempo: count-in, then the karaoke fill moves
await page.keyboard.press('r');
await page.keyboard.press('Space');
await page.locator('.count-in').waitFor();
await page.waitForTimeout(5200); // 1 bar count-in at 72 BPM ≈ 3.3 s, then into the song
assert.ok(await page.locator('.lyr-fill, .row-chord.now').count() > 0, 'karaoke fill or playing chord drawn');
await page.locator('.chord-panel svg').first().waitFor();
await page.screenshot({ path: join(shots, 'amz-stage-scroll.png') });
await page.keyboard.press('Space');
console.log('✓ count-in, karaoke fill, chord panel');

// Page mode never scrolls
await page.mouse.move(400, 400);
await page.getByRole('button', { name: 'Page mode' }).click();
assert.equal(await page.locator('.scroller').count(), 0);
assert.equal(await page.locator('.page-current').count(), 1);
await page.screenshot({ path: join(shots, 'amz-stage-page.png') });
// 4 lines: a still page; the highlight moves, the lines do not; the page turns after its 4th line
await page.keyboard.press('r');
await page.getByRole('button', { name: '2 lines' }).click();
const tops = () => page.locator('.page-slot').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
const texts = () => page.locator('.page-slot').evaluateAll(els => els.map(e => e.textContent));
const t0 = await tops(); const x0 = await texts();
assert.equal(t0.length, 4);
for (let k = 1; k < 4; k++) {
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(80);
  assert.deepEqual(await tops(), t0, 'lines stay still within a page');
  assert.deepEqual(await texts(), x0);
  assert.equal(await page.locator('.page-slot.current').count(), 1);
}
assert.equal(await page.locator('.page-turn').count(), 1, 'next-page preview on the last line');
await page.keyboard.press('ArrowRight'); await page.waitForTimeout(80);
assert.notDeepEqual(await texts(), x0, 'page turned');
await page.screenshot({ path: join(shots, 'amz-stage-page4.png') });
await page.getByRole('button', { name: '4 lines' }).click();
console.log('✓ 4-line page stays still and turns after line 4');
await page.getByRole('button', { name: 'Scroll mode' }).click();
console.log('✓ page mode');

// A take, rated Keeper
await page.getByRole('button', { name: 'New take' }).click();
await page.waitForTimeout(1200);
await page.getByRole('button', { name: '● End take' }).click();
await page.getByPlaceholder('bridge rushed, dog barked…').fill('smoke test, "quoted", ok');
await page.getByRole('button', { name: '★ Keeper' }).click();
const csv = readFileSync(join(data, 'takes/river-lights-amz-demo-amz-demo.csv'), 'utf8');
assert.match(csv, /^take,start,duration,spot,rating,note\n1,\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d,0:0[12],fireplace room,keeper,"smoke test, ""quoted"", ok"\n$/);
console.log('✓ take saved:', csv.trim().split('\n')[1]);

// How Low diagram is for D A D F# B E
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'Paper Lanterns' }).getByRole('button', { name: 'Edit' }).click();
const am = await page.locator('.chord-diagram svg[aria-label^="Am:"]').getAttribute('aria-label');
assert.notEqual(am, 'Am: x 0 2 2 1 0', 'alternate tuning shape');
console.log('✓ Am in D A D F# B E:', am);
await app.close();

// Restart: the take is still there with its time
({ app, page } = await launch());
await page.locator('.song-card', { hasText: 'River Lights' }).getByText(/best: take 1/).waitFor();
await page.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: 'Takes' }).click();
await page.getByRole('cell', { name: 'fireplace room' }).waitFor();
console.log('✓ take shown after restart');

// Share on home Wi-Fi: the same interface and API on the network address
await page.getByRole('button', { name: '← Library' }).click();
await page.getByRole('button', { name: 'Settings' }).click();
await page.getByLabel(/Serve the songbook on this network/).check();
const url = await page.locator('.share code.big').first().innerText();
assert.ok(await page.locator('.share img').count(), 'QR code shown');
const html = await (await fetch(url)).text();
assert.match(html, /AMZ Songbook/);
const songs = await (await fetch(url + 'api/listSongs', { method: 'POST', body: '[]' })).json();
assert.ok(songs.some(s => s.meta.title === 'Paper Lanterns'));
assert.equal((await fetch(url + 'api/chooseDataDir', { method: 'POST', body: '[]' })).status, 404, 'desktop-only methods are not shared');
await page.screenshot({ path: join(shots, 'amz-settings.png') });
await page.getByLabel(/Serve the songbook on this network/).uncheck();
console.log('✓ shared on', url);
await app.close();

assert.deepEqual(errors, [], `console errors: ${errors.join('\n')}`);
console.log('SMOKE OK', { data, shots });
