// End-to-end smoke test of the built app (npm run smoke). Uses a temporary songs folder.
import { _electron as electron } from 'playwright-core';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url).pathname;
const data = mkdtempSync(join(tmpdir(), 'amz-data-'));
const user = mkdtempSync(join(tmpdir(), 'amz-user-'));
const shots = process.env.SHOTS || tmpdir();
const env = { ...process.env, AMZ_DATA_DIR: data, AMZ_USER_DATA: user };
// Its own share port, so a running copy of the app (sharing on 4747) doesn't get in the way.
writeFileSync(join(user, 'settings.json'), JSON.stringify({ sharePort: 4799, lyricsLead: 0, artwork: false })); // lead 0: rows are checked against the beat itself

const errors = [];

async function launch() {
  const app = await electron.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', join(root, 'out/main/index.js')], env, cwd: root });
  const page = await app.firstWindow();
  // The microphone plays an A string 20 cents flat (A2 = 110 Hz), so the tuner strip has something to hear.
  await page.evaluate(hz => localStorage.setItem('amz-fake-mic', String(hz)), 110 * 2 ** (-20 / 1200));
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
// The seeded demo song (old line format) was moved to bar notation at start, after a backup.
assert.match(readFileSync(join(data, 'songs/river-lights-amz-demo-amz-demo.cho'), 'utf8'), /\{x_bars: 1\}/);
assert.ok(readdirSync(data).some(f => f.startsWith('songs-backup-')), 'backup made before converting');
console.log('✓ old songs converted to bars (backup kept)');
// A fast song (240 BPM: 1 s per bar) with a held bar and a 4-bar instrumental, in bar notation.
const now = new Date().toISOString();
writeFileSync(join(data, 'songs/held-test.json'), JSON.stringify({ slug: 'held-test', title: 'Held Test', artist: 'x', bpm: 240, timeSignature: '4/4', tuning: 'E A D G B E', capo: 0, transpose: 0, simplify: false, chordsAreShapes: true, status: 'learning', language: 'English', spot: '', notes: '', key: '', barOverrides: {}, createdAt: now, updatedAt: now }));
writeFileSync(join(data, 'songs/held-test.cho'), '{time: 4/4}\n{x_bars: 1}\n{start_of_verse: Verse}\n| [G]made up words | [C]hold this | - |\n| [G] | [D] | [Em] | [C] |\n| [G]next line starts | [D]here |\n{end_of_verse}\n');

// Paste import
await page.getByRole('button', { name: '+ New song' }).click();
// The search is first, with the cursor in it.
assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Search for chords', 'search box focused');
await page.screenshot({ path: join(shots, 'amz-new-song.png') });
// Save without a title: the message is visible at the top and the title field gets the cursor.
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByRole('alert').filter({ hasText: 'Give the song a title' }).waitFor();
assert.equal(await page.evaluate(() => document.activeElement?.closest('label')?.textContent?.startsWith('Title')), true);
await page.getByText('…or paste a chord sheet').click();
await page.getByLabel('Paste a chord sheet').fill(readFileSync(join(root, 'test/fixtures/ug-style.txt'), 'utf8'));
await page.getByRole('button', { name: 'Convert to ChordPro' }).click();
await page.getByText(/Imported 4 sections/).waitFor();
assert.equal(await page.getByLabel('Tuning, low to high').inputValue(), 'D A D F# B E');
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByText('Saved “Paper Lanterns”.').waitFor({ timeout: 8000 }).catch(async e => { await page.screenshot({ path: join(shots, 'amz-fail.png') }); console.log('ERRORS:', await page.locator('.error, [role=alert]').allInnerTexts()); throw e; });
assert.ok(existsSync(join(data, 'songs/paper-lanterns-the-test-band.cho')), 'cho saved');
const saved = readFileSync(join(data, 'songs/paper-lanterns-the-test-band.cho'), 'utf8');
assert.match(saved, /\{x_bars: 1\}/);
assert.match(saved, /\| \[Am\]Paper lanterns \| \[G\]over water \|/);
await page.screenshot({ path: join(shots, 'amz-edit.png') });
console.log('✓ paste import saved as ChordPro');
// After saving: straight on to another new song.
await page.getByRole('button', { name: '+ Add another new song' }).click();
await page.getByRole('heading', { name: 'Find the song' }).waitFor();
assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Search for chords');
assert.equal(await page.getByLabel('Title').inputValue(), '', 'a fresh song');
console.log('✓ + Add another new song after saving: a fresh, empty new song');

// Stage: pedal keys advance lines
await page.getByRole('button', { name: '← Library' }).click();
// Library: status straight from the card (saved), sort by status within a filter.
await page.getByLabel('Status of Held Test').selectOption('ready');
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.json'), 'utf8'), /"status": ?"ready"/);
await page.getByRole('group', { name: 'Status' }).getByRole('button', { name: 'ready', exact: true }).click();
assert.ok((await page.locator('.song-card').count()) >= 1);
await page.getByRole('group', { name: 'Status' }).getByRole('button', { name: 'All', exact: true }).click();
await page.getByLabel('Sort by').selectOption('title');
const titles = await page.locator('.song-card h2').allInnerTexts();
assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b)), 'sorted by title');
await page.getByLabel('Sort by').selectOption('status');
await page.getByLabel('Status of Held Test').selectOption('learning');
await page.waitForTimeout(300);
console.log('✓ library: status from the card, filter + sort');
await page.getByLabel('Picture strength').fill('0.4');
await page.waitForTimeout(300);
assert.match(readFileSync(join(user, 'settings.json'), 'utf8'), /"artOpacity": ?0\.4/);
await page.getByRole('button', { name: /Pictures on/ }).click();
assert.equal(await page.getByLabel('Picture strength').count(), 0, 'pictures off hides the slider');
await page.getByRole('button', { name: /Pictures off/ }).click();
console.log('✓ card pictures: on/off and strength saved (online lookup off in tests)');
// Playlists: create one, add two songs from their cards, reorder, play the set, go to the next song.
await page.getByRole('button', { name: '+ New playlist' }).click();
await page.getByLabel('Playlist name').fill('Friday set');
await page.keyboard.press('Enter');
await page.getByRole('button', { name: /♫ Friday set/ }).waitFor();
for (const t of ['River Lights', 'Held Test']) {
  await page.getByRole('button', { name: 'All songs' }).click();
  await page.getByLabel(new RegExp(`Playlists for ${t}`)).click();
  await page.getByRole('group', { name: 'Playlists' }).getByLabel('Friday set').check();
  await page.keyboard.press('Escape');
}
await page.getByRole('button', { name: /♫ Friday set/ }).click();
assert.deepEqual(await page.locator('.song-card h2').allInnerTexts(), ['River Lights (AMZ demo)', 'Held Test']);
await page.getByRole('button', { name: 'Move Held Test up' }).click();
await page.waitForTimeout(300);
assert.deepEqual(await page.locator('.song-card h2').allInnerTexts(), ['Held Test', 'River Lights (AMZ demo)']);
assert.match(readFileSync(join(data, 'playlists.json'), 'utf8'), /"held-test",\s*"river-lights/);
await page.getByRole('button', { name: '▶ Play set' }).click();
await page.getByText(/Friday set · 1\/2/).waitFor();
await page.getByRole('button', { name: 'Next song' }).click();
await page.getByText(/Friday set · 2\/2/).waitFor();
assert.match(await page.locator('.stage-top .title').innerText(), /River Lights/);
await page.getByRole('button', { name: '← Library' }).click();
await page.getByRole('button', { name: 'All songs' }).click();
console.log('✓ playlists: created, songs added from the cards, reordered, played as a set (next song)');
await page.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: '▶ Stage' }).click();
const current = () => page.locator('.stage-line.current').innerText();
await page.waitForTimeout(400); // the stage loads the song, then listens for keys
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

// Transpose on stage (in More). River Lights is "ready", so tempo and key are locked until unlocked for this visit.
await page.getByRole('button', { name: '🔒 Locked' }).click();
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
assert.ok(await page.locator('.lyr-fill, .square.now, .bar.now').count() > 0, 'karaoke fill or the playing bar drawn');
let dots = 0;
for (let t0 = Date.now(); Date.now() - t0 < 1500 && dots !== 1; await page.waitForTimeout(50)) dots = await page.locator('.stage-line.current .beat-dots i.on').count();
if (dots !== 1) console.log('DOTS DEBUG', dots, await page.evaluate(() => ({ cur: document.querySelectorAll('.stage-line.current').length, now: document.querySelectorAll('.bar.now, .square.now').length, dotsAll: document.querySelectorAll('.beat-dots').length, on: document.querySelectorAll('.beat-dots i.on').length, curCls: document.querySelector('.stage-line.current')?.className, nowRow: document.querySelector('.bar.now, .square.now')?.closest('.stage-line')?.className, playing: !!document.querySelector('[aria-label=Pause]') })));
assert.equal(dots, 1, 'beat indicator in the current bar');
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
const texts = () => page.locator('.page-slot').evaluateAll(els => els.map(e => e.textContent.replace(/ \d+\/\d+/, '')));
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
await page.getByRole('button', { name: 'Rec takes' }).click(); // armed: Play from the top starts a take
await page.keyboard.press('r');
await page.getByRole('button', { name: 'Play', exact: true }).click();
await page.getByRole('button', { name: 'Discard take' }).waitFor();
await page.getByRole('button', { name: 'Discard take' }).click(); // thrown away, not logged
await page.getByRole('button', { name: 'Pause' }).click();
await page.keyboard.press('r');
await page.getByRole('button', { name: 'Play', exact: true }).click();
await page.getByRole('button', { name: 'Pause' }).click();
await page.waitForTimeout(1200);
await page.getByRole('button', { name: '● End take' }).click();
await page.getByPlaceholder('bridge rushed, dog barked…').fill('smoke test, "quoted", ok');
await page.getByRole('button', { name: '★ Keeper' }).click();
const csv = readFileSync(join(data, 'takes/river-lights-amz-demo-amz-demo.csv'), 'utf8');
assert.match(csv, /^take,start,duration,spot,rating,note\n1,\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d,0:0[12],fireplace room,keeper,"smoke test, ""quoted"", ok"\n$/);
console.log('✓ take saved:', csv.trim().split('\n')[1]);
await page.getByRole('button', { name: 'Rec takes' }).click(); // off again for the rest
console.log('✓ Rec takes: Play from the top starts a take; Discard throws it away');
// Tuner strip: on by default at the top of the stage, hears the (fake) A string 20¢ flat, hides and comes back.
{
  const strip = page.getByRole('region', { name: 'Tuner' });
  await strip.waitFor();
  assert.equal(await strip.locator('.error').count(), 0, 'microphone opened');
  assert.equal(await strip.locator('.ts-string').count(), 6);
  await strip.locator('.ts-string[data-state="off"]').first().waitFor({ timeout: 5000 });
  const heard = await strip.locator('.ts-string.now').getAttribute('aria-label');
  assert.match(heard, /^String 5 A: (1[5-9]|2[0-5]) cents flat, tune up$/, heard);
  await page.screenshot({ path: join(shots, 'amz-tuner-strip.png') });
  await page.getByRole('button', { name: 'Live tune check' }).click();
  await page.waitForTimeout(400);
  assert.match(readFileSync(join(user, 'settings.json'), 'utf8'), /"liveTune": ?true/, 'live tune check saved');
  await page.getByRole('button', { name: 'Live tune check' }).click();
  await page.getByRole('button', { name: 'Hide tuner' }).click();
  await strip.waitFor({ state: 'detached' });
  await page.waitForTimeout(300);
  assert.match(readFileSync(join(user, 'settings.json'), 'utf8'), /"tunerOff": ?true/, 'hidden is remembered');
  await page.getByRole('button', { name: 'Tuner', exact: true }).click();
  await strip.waitFor();
}
console.log('✓ tuner strip: on at the top, A string heard 20¢ flat, live check toggles, hides and comes back');

// How Low diagram is for D A D F# B E
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'Paper Lanterns' }).getByRole('button', { name: 'Edit' }).click();
const am = await page.locator('.chord-diagram svg[aria-label^="Am:"]').getAttribute('aria-label');
assert.notEqual(am, 'Am: x 0 2 2 1 0', 'alternate tuning shape');
console.log('✓ Am in D A D F# B E:', am);

// A held bar and a 4-bar instrumental never advance early (240 BPM, 1 s per bar, 1-bar count-in).
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'Held Test' }).getByRole('button', { name: '▶ Stage' }).click();
const rowText = () => page.locator('.stage-line.current').innerText().then(t => t.replace(/\s+/g, ' '));
await page.getByRole('button', { name: 'Play', exact: true }).click();
const tPlay = Date.now(); const seen = [];
while (Date.now() - tPlay < 10500) { seen.push([Date.now() - tPlay, await page.locator('.stage-line.current .instrumental').count(), /next line/.test(await rowText())]); await page.waitForTimeout(100); }
await page.keyboard.press('Space');
const firstNext = seen.find(s => s[2]); const firstInstr = seen.find(s => s[1]);
assert.ok(firstInstr && firstInstr[0] >= 3800, `instrumental started at ${firstInstr?.[0]} ms (not before 4 s)`);
assert.ok(firstNext && firstNext[0] >= 7800, `next row started at ${firstNext?.[0]} ms (not before 8 s)`);
console.log(`✓ held bar + 4-bar instrumental: instrumental at ${firstInstr[0]} ms, next row at ${firstNext[0]} ms (due 4000 / 8000)`);

// ▶ on the left of a row goes to it; tapping a chord name shows its diagram (iPad has no hover).
await page.keyboard.press('r');
await page.locator('.stage-line').nth(2).hover();
await page.getByRole('button', { name: 'Go to row 3' }).click();
assert.match(await rowText(), /next line/);
await page.locator('.stage-line').nth(2).locator('[data-chord="D"]').first().click();
await page.locator('.chord-hover svg[aria-label^="D:"]').waitFor();
assert.equal(await page.locator('.word-menu').count(), 0, 'a chord tap does not open the word menu');
await page.mouse.click(5, 300);
await page.locator('.stage-line').nth(1).hover();
await page.getByRole('button', { name: 'Row 2 menu' }).click();
await page.getByRole('button', { name: 'Rhythm editor for row 2' }).click();
await page.locator('.overlay-panel .rhythm').waitFor();
assert.match(await page.locator('.overlay-panel .rhythm strong').first().innerText(), /row 2/);
await page.getByRole('button', { name: 'Close rhythm editor' }).click();
console.log('✓ go-to and rhythm icons; tap a chord for its diagram');

// The bar menu on the stage: + bar after, and play from a bar.
await page.locator('.stage-line').nth(0).locator('.chunk', { hasText: 'made' }).locator('.lyr').click();
await page.getByRole('dialog', { name: 'Edit at this spot' }).waitFor();
await page.getByRole('button', { name: 'Add an empty bar after this one' }).hover();
await page.waitForTimeout(300);
await page.screenshot({ path: join(shots, 'amz-bar-menu.png') });
await page.getByRole('button', { name: 'Add an empty bar after this one' }).click();
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\| \[G\]made up words \| - \| \[C\]hold this \| - \|/, 'bar added after on the stage');
// Undo in the bar menu itself (it stays open after a change)
await page.getByRole('dialog', { name: 'Edit at this spot' }).getByRole('button', { name: 'Undo' }).click();
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\| \[G\]made up words \| \[C\]hold this \| - \|/, 'undo in the menu removed the added bar');
await page.getByRole('dialog', { name: 'Edit at this spot' }).getByRole('button', { name: 'Redo' }).click();
await page.waitForTimeout(300);
await page.keyboard.press('Escape');
// Undo / redo on the stage (button and ⌘Z)
await page.locator('.stage-bottom').getByRole('button', { name: 'Undo', exact: true }).click();
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\| \[G\]made up words \| \[C\]hold this \| - \|/, 'undo removed the added bar');
await page.keyboard.press('Meta+Shift+z');
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\| \[G\]made up words \| - \| \[C\]hold this \| - \|/, 'redo added it back');
await page.locator('.stage-line').nth(0).locator('.chunk', { hasText: 'hold' }).locator('.lyr').click();
await page.getByRole('button', { name: '▶ Play from this bar' }).click();
await page.waitForTimeout(150);
assert.equal(await page.getByRole('button', { name: 'Pause' }).count(), 1, 'playing');
await page.keyboard.press('Space');
// remove the added (empty) bar again: click it (bar 2) and Remove bar
await page.locator('.stage-line').nth(0).locator('.bar.rest').first().locator('.lyr').click();
await page.getByRole('button', { name: 'Remove this bar (its words and chords move to the bar before)' }).click();
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\| \[G\]made up words \| \[C\]hold this \| - \|/, 'bar removed again');
console.log('✓ stage bar menu: bar added after, undo/redo, play from a bar, bar removed');
// Don't play a row (shown, skipped by playback), then undo
await page.locator('.stage-line').nth(1).locator('.square').first().click();
await page.getByRole('button', { name: "Don't play this row" }).click();
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\{x_skip\}\n\| \[G\] \| \[D\]/);
assert.equal(await page.locator('.stage-line').nth(1).locator('.not-played').count(), 1);
await page.getByRole('dialog', { name: 'Edit at this spot' }).getByRole('button', { name: 'Undo' }).click();
await page.waitForTimeout(300);
await page.keyboard.press('Escape');
assert.doesNotMatch(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /x_skip/);
console.log("✓ don't play a row (marked, skipped), undone");

// Stop marker after row 1; the bar open in the menu is highlighted; ▶ on the current row plays from it.
await page.locator('.stage-line').nth(0).locator('.chunk', { hasText: 'made' }).locator('.lyr').click();
assert.equal(await page.locator('.stage-line').nth(0).locator('.bar.editing').count(), 1, 'the clicked bar is highlighted');
await page.getByRole('button', { name: 'Stop after this row' }).click();
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\{x_stop\}\n\| \[G\]made up words/);
assert.equal(await page.locator('.stage-line').nth(0).locator('.stop-mark').count(), 1);
await page.keyboard.press('r');
await page.locator('.stage-line').nth(0).hover();
await page.getByRole('button', { name: 'Play from row 1' }).click(); // ▶ on the row you are on plays
await page.getByRole('button', { name: 'Pause' }).waitFor();
await page.waitForTimeout(4600); // count-in 1 s + row 1 (3 bars at 240 BPM = 3 s)
assert.equal(await page.getByRole('button', { name: 'Play', exact: true }).count(), 1, 'stopped at the marker');
assert.match((await page.locator('.stage-line.current').innerText()).replace(/\s+/g, ' '), /made up words/);
await page.getByRole('button', { name: 'Remove the stop marker' }).click(); // click the ⏹ stop badge
await page.waitForTimeout(300);
assert.doesNotMatch(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /x_stop/, 'badge click removed the marker');
console.log('✓ stop marker ends playback after its row; ▶ on the current row plays; edited bar highlighted');
// Start marker on row 3: rows 1–2 are shown but not played; the badge removes it.
await page.locator('.stage-line').nth(2).locator('.chunk', { hasText: 'next' }).locator('.lyr').click();
await page.getByRole('button', { name: 'Song starts here' }).click();
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\{x_start\}\n\| \[G\]next line/);
assert.equal(await page.locator('.stage-line').nth(0).locator('.not-played').count(), 1, 'rows above the start are not played');
assert.equal(await page.locator('.stage-line').nth(2).locator('.start-mark').count(), 1);
await page.getByRole('button', { name: 'Remove the start marker' }).click();
await page.waitForTimeout(300);
assert.doesNotMatch(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /x_start/, 'badge click removed the start');
console.log('✓ start marker: rows above not played; badge removes it');
// Scroll by hand: stopped, the view stays where you put it; on Play it glides back to the active line.
await page.keyboard.press('r');
await page.waitForTimeout(600);
const rowAt = () => page.evaluate(() => { const vp = document.querySelector('.viewport'); const r = document.querySelector('.stage-line.current'); const a = vp.getBoundingClientRect(); const b = r.getBoundingClientRect(); return (b.top + b.height / 2 - a.top) / vp.clientHeight; });
const before = await rowAt();
const vpBox = await page.locator('.viewport').boundingBox();
await page.mouse.move(vpBox.x + vpBox.width / 2, vpBox.y + vpBox.height / 2);
await page.mouse.wheel(0, 400);
await page.waitForTimeout(2200);
const scrolled = await rowAt();
assert.ok(scrolled < before - 0.2, `scrolled away (${before.toFixed(2)} → ${scrolled.toFixed(2)})`);
await page.keyboard.press('Space'); // play
await page.waitForTimeout(1200 + 1500 + 2500); // count-in, hold, glide
const back = await rowAt();
await page.keyboard.press('Space');
assert.ok(back > -0.1 && back < 0.5, `back on the active line (${back.toFixed(2)})`);
console.log(`✓ scroll by hand: stays while stopped (${scrolled.toFixed(2)}), glides back when playing (${back.toFixed(2)})`);

// ✎ Edit song goes to the editor; songs past "learning" are locked on the stage until unlocked.
await page.getByRole('button', { name: '✎ Edit song' }).click();
await page.getByRole('heading', { name: 'Held Test' }).waitFor();
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: '▶ Stage' }).click();
await page.waitForTimeout(400);
await page.locator('.stage-line').nth(1).hover();
assert.equal(await page.getByRole('button', { name: 'Edit row 2' }).count(), 0, 'locked: no row editing');
await page.locator('.stage-line').nth(1).locator('.lyr').first().click();
assert.equal(await page.getByRole('dialog', { name: 'Edit at this spot' }).count(), 0, 'locked: no bar menu');
// Locked: tempo and key stay as they are (buttons and keys); touching them flashes the lock.
const bpmNow = async () => (await page.locator('.stage-bottom .stepper output').first().innerText()).replace(/\D/g, '');
const bpm0 = await bpmNow(); const song0 = readFileSync(join(data, 'songs/river-lights-amz-demo-amz-demo.json'), 'utf8');
await page.getByRole('button', { name: 'Faster' }).click({ force: true }); // aria-disabled: a real click still lands and flashes the lock
for (const k of ['ArrowUp', 't', 't', 't', 't', 't', '+', '-']) { await page.keyboard.press(k); await page.waitForTimeout(80); }
await page.waitForTimeout(500);
assert.equal(await bpmNow(), bpm0, 'locked: tempo unchanged');
assert.equal(readFileSync(join(data, 'songs/river-lights-amz-demo-amz-demo.json'), 'utf8'), song0, 'locked: song file unchanged (tempo, key)');
assert.equal(await page.locator('button.lock.nudge').count(), 1, 'the lock flashes');
assert.equal(await page.locator('.tap.locked-ctl').count(), 1, 'tap tempo shows locked');
await page.getByRole('button', { name: '🔒 Locked' }).click();
await page.locator('.stage-line').nth(1).hover();
assert.equal(await page.getByRole('button', { name: 'Edit row 2' }).count(), 1, 'unlocked: row editing');
await page.getByRole('button', { name: 'Faster' }).click();
assert.equal(await bpmNow(), String(Number(bpm0) + 1), 'unlocked: tempo changes');
await page.getByRole('button', { name: 'Slower' }).click();
await page.getByRole('button', { name: '🔓 Editing' }).click();
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'Held Test' }).getByRole('button', { name: '▶ Stage' }).click();
await page.waitForTimeout(400);
console.log('✓ edit song from the stage; ready songs locked on the stage until unlocked: rows, bar menu, tempo (buttons, ↑, tap), key');

// Click in the words: a new bar at a word, a chord's beat; hover a chord for its diagram.
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'Held Test' }).getByRole('button', { name: 'Edit' }).click();
await page.locator('.preview-row').nth(2).locator('.chunk', { hasText: 'starts' }).locator('.lyr').click();
await page.getByRole('button', { name: 'Start a new bar at this word' }).click();
await page.locator('.preview-row').nth(0).locator('.chunk', { hasText: 'made' }).locator('.lyr').click();
await page.getByRole('button', { name: 'G on beat 2' }).click();
await page.keyboard.press('Escape');
await page.locator('.preview-row').nth(0).locator('[data-chord="C"]').first().hover();
await page.locator('.chord-hover svg[aria-label^="C:"]').waitFor();
await page.screenshot({ path: join(shots, 'amz-hover.png') });
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByText('Saved “Held Test”.').waitFor();
const clicked = readFileSync(join(data, 'songs/held-test.cho'), 'utf8');
assert.match(clicked, /\| \[G\]next line \| starts \| \[D\]here \|/, 'new bar at the clicked word');
assert.match(clicked, /\[G@2\]made up words/, 'chord moved to beat 2');
console.log('✓ click in the words: new bar at a word, chord on beat 2; chord diagram on hover');

// Row editor (✎): add a row after, put a chord on a word with the palette.
await page.getByRole('button', { name: 'Edit row 1' }).click();
await page.getByRole('button', { name: '+ Row after' }).click();
await page.locator('.row-editor').waitFor();
// the cursor is in the new row's text: type its words
await page.keyboard.type('brand new made | up row');
await page.keyboard.press('Enter');
await page.locator('.re-chords').getByRole('button', { name: 'D', exact: true }).click();
await page.locator('.re-preview .chunk', { hasText: 'row' }).locator('.lyr').click();
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByText('Saved “Held Test”.').waitFor();
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\| brand new made \| up \[D[^\]]*\]row \|\n/, 'new row with a chord on "row"');
assert.equal(await page.locator('.row-editor').count(), 0, 'clicking away (Save) closes the row editor');
await page.getByRole('button', { name: 'Edit row 2' }).click();
// Type a chord that is not in the song yet (no prompt dialogs in the Mac app)
await page.locator('.re-chords').getByLabel('Type a chord').fill('Bm7');
await page.locator('.re-chords').getByRole('button', { name: 'Add' }).click();
await page.locator('.re-preview .chunk', { hasText: 'brand' }).locator('.lyr').click();
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.waitForTimeout(300);
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\[Bm7\]brand/);
console.log('✓ row editor: row added after (typed in place), chords placed on words, a typed chord');

// Ultimate Guitar tab: edit words there; the preview and the bar notation follow (rests kept); copy for posting.
await page.getByRole('tab', { name: 'Ultimate Guitar' }).click();
const ugBox = page.getByLabel('Ultimate Guitar sheet');
const ugBefore = await ugBox.inputValue();
assert.match(ugBefore, /\[Verse\]/);
await ugBox.fill(ugBefore.replace('made up words', 'sung up words')); // same length: the chords stay over the same words
await page.locator('.preview').getByText('sung').waitFor();
await page.getByRole('tab', { name: 'Bar notation' }).click();
let barsNow = '';
const barsWant = /\| \[G@2\]sung up words \| \[C\]hold this \| - \|\n\| \[Bm7\]brand new made \| up \[D@3\]row \|/;
for (let t0 = Date.now(); Date.now() - t0 < 3000; await page.waitForTimeout(100)) { barsNow = await page.getByLabel('ChordPro sheet').inputValue(); if (barsWant.test(barsNow)) break; }
if (!barsWant.test(barsNow)) console.log('bar notation was:\n' + barsNow);
assert.match(barsNow, /\| \[G@2\]sung up words \| \[C\]hold this \| - \|\n\| \[Bm7\]brand new made \| up \[D@3\]row \|/, 'words changed, chord beat and rest kept, next row untouched');
await page.getByRole('tab', { name: 'Ultimate Guitar' }).click();
await page.getByRole('button', { name: 'Copy for Ultimate Guitar' }).click();
const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
assert.match(clip, /\[Verse\]\n\s*G\s+C\n\s*sung up words hold this/);
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByText('Saved “Held Test”.').waitFor();
await page.getByRole('tab', { name: 'Bar notation' }).click();
console.log('✓ Ultimate Guitar tab: edits sync to the preview and bars (rests kept); copied for posting');

// Rhythm editor in the song editor: add a bar, drag a chord to beat 3, undo/redo, save.
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'Held Test' }).getByRole('button', { name: 'Edit' }).click();
await page.locator('.preview-row').first().getByRole('button', { name: 'Rhythm' }).click();
await page.getByRole('button', { name: 'Add a bar after bar 1' }).click();
assert.equal(await page.locator('.rh-bar').count(), 4);
const chip = page.locator('.rh-bar').nth(2).locator('.rh-chip').first(); // C, now in bar 3
const target = page.locator('.rh-bar').nth(0).locator('.rh-cell').nth(3); // bar 1, beat 4
const a = await chip.boundingBox(); const b = await target.boundingBox();
await page.mouse.move(a.x + 12, a.y + a.height / 2); await page.mouse.down();
await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 }); await page.mouse.up();
assert.equal(await page.locator('.rh-bar').nth(0).locator('.rh-cell').nth(3).locator('.rh-chip').count(), 1, 'chord dropped on beat 4');
await page.getByRole('button', { name: '↶ Undo' }).click();
assert.equal(await page.locator('.rh-bar').nth(0).locator('.rh-cell').nth(3).locator('.rh-chip').count(), 0, 'undo');
await page.getByRole('button', { name: '↷ Redo' }).click();
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByText('Saved “Held Test”.').waitFor();
assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\[C@4\]/);
await page.screenshot({ path: join(shots, 'amz-rhythm.png') });
console.log('✓ rhythm editor: add bar, drag chord to beat 4, undo/redo, saved as @4');
await page.getByRole('button', { name: '← Library' }).click();
await app.close();

// Restart: the take is still there with its time
({ app, page } = await launch());
await page.locator('.song-card', { hasText: 'River Lights' }).getByText(/best: take 1/).waitFor();
await page.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: 'Takes' }).click();
await page.getByRole('cell', { name: 'fireplace room' }).waitFor();
console.log('✓ take shown after restart');
// Usage log: controls and views are logged locally; no lyrics.
await page.waitForTimeout(5600);
const usage = readFileSync(join(data, 'usage-log.jsonl'), 'utf8');
assert.match(usage, /"kind":"view"/); assert.match(usage, /"what":"Play"/);
assert.doesNotMatch(usage, /made up words|next line starts/, 'no lyrics in the usage log');
console.log(`✓ usage log: ${usage.trim().split('\n').length} events, no lyrics`);

// Share on home Wi-Fi: the same interface and API on the network address
await page.getByRole('button', { name: '← Library' }).click();
await page.getByRole('button', { name: 'Settings' }).click();
await page.getByLabel(/Serve the songbook on this network/).check();
const url = await page.locator('.share code.big').first().innerText();
assert.ok(await page.locator('.share img').count(), 'QR code shown');
const html = await (await fetch(url)).text();
assert.match(html, /Acoustic Music Zone Songbook/);
const songs = await (await fetch(url + 'api/listSongs', { method: 'POST', body: '[]' })).json();
assert.ok(songs.some(s => s.meta.title === 'Paper Lanterns'));
assert.equal((await fetch(url + 'api/chooseDataDir', { method: 'POST', body: '[]' })).status, 404, 'desktop-only methods are not shared');
await page.screenshot({ path: join(shots, 'amz-settings.png') });
console.log('✓ shared on', url);

// Sync: a second device (a window loading the shared address, like the iPad) follows the Mac's playback.
await app.evaluate(({ BrowserWindow }, u) => { const w = new BrowserWindow({ width: 1000, height: 700, show: false }); void w.loadURL(u); }, url);
const ipad = await app.waitForEvent('window');
await ipad.getByRole('heading', { name: 'Songbook', exact: true }).waitFor();
await ipad.locator('.song-card', { hasText: 'Held Test' }).getByRole('button', { name: '▶ Stage' }).click();
await ipad.getByLabel('Sync').selectOption('follow');
await ipad.getByText('waiting for a leader…').waitFor();
await page.getByRole('button', { name: '← Library' }).click();
await page.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: '▶ Stage' }).click();
await page.getByLabel('Sync').selectOption('lead');
await ipad.locator('main.stage[data-slug="river-lights-amz-demo-amz-demo"]').waitFor(); // the follower opened the leader's song
await page.getByRole('button', { name: 'Play', exact: true }).click();
await ipad.locator('main.stage[data-phase="playing"]').waitFor({ timeout: 8000 });
await page.waitForTimeout(1500);
const beatOf = p => p.evaluate(() => { const r = document.querySelector('.stage-line.current'); return r ? [...document.querySelectorAll('.stage-line')].indexOf(r) : -1; });
const rowsSeen = [];
for (let i = 0; i < 6; i++) { rowsSeen.push([await beatOf(page), await beatOf(ipad)]); await page.waitForTimeout(700); }
const same = rowsSeen.filter(([a, b]) => a === b).length;
assert.ok(same >= 5, `follower on the leader's row (${JSON.stringify(rowsSeen)})`);
// Beat difference: both read at (nearly) the same moment, the reading order alternated to cancel the gap between reads.
const diffs = [];
for (let i = 0; i < 8; i++) {
  const [x, y] = i % 2 ? [ipad, page] : [page, ipad];
  const bx = Number(await x.locator('main.stage').getAttribute('data-beat')); const by = Number(await y.locator('main.stage').getAttribute('data-beat'));
  diffs.push(i % 2 ? bx - by : by - bx); await page.waitForTimeout(150);
}
const meanDiff = diffs.reduce((a, b) => a + b, 0) / diffs.length;
assert.ok(Math.abs(meanDiff) < 0.15, `follower within 0.15 beat (mean ${meanDiff.toFixed(3)})`);
console.log(`✓ sync: follower − leader = ${meanDiff.toFixed(3)} beat on average (72 BPM: ${(meanDiff / 1.2 * 1000).toFixed(0)} ms)`);
assert.equal(await ipad.locator('.transport button.play').isDisabled(), true, "the follower's transport is the leader's");
await page.mouse.move(300, 300); await page.mouse.move(320, 310); // controls fade while playing: wake them
await page.getByRole('button', { name: 'Pause' }).click();
await ipad.locator('main.stage[data-phase="stopped"]').waitFor({ timeout: 5000 });
console.log(`✓ sync: follower opened the leader's song, played on the same row ${same}/6 checks, stopped with it`);
// Live update: a status changed on the Mac shows on the other device's library.
await page.getByLabel('Sync').selectOption('off');
await ipad.getByLabel('Sync').selectOption('off');
await ipad.getByRole('button', { name: '← Library' }).click();
await page.getByRole('button', { name: '← Library' }).click();
await page.getByLabel('Status of Held Test').selectOption('recorded');
await ipad.waitForFunction(() => document.querySelector('[aria-label="Status of Held Test"]')?.value === 'recorded', null, { timeout: 5000 });
await page.getByLabel('Status of Held Test').selectOption('learning');
console.log('✓ live update: a change on the Mac shows on the other device');
// A second guitar (capo 5) for River Lights: written next to the song, never into the main sheet; picked per device.
{
  const choPath = join(data, 'songs/river-lights-amz-demo-amz-demo.cho');
  const choBefore = readFileSync(choPath, 'utf8');
  await page.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('tab', { name: /^Guitar 2/ }).click();
  await page.getByRole('button', { name: '+ Add a second guitar' }).click();
  for (let k = 0; k < 5; k++) await page.getByRole('button', { name: 'Guitar 2 capo up' }).click();
  await page.getByLabel('Guitar 2 riff for Chorus').fill('e|---3---5---|\nB|-3---3---3-|');
  await page.getByLabel('Guitar 2 note for Chorus').fill('let ring');
  await page.screenshot({ path: join(shots, 'amz-guitar2-edit.png') });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved “River Lights (AMZ demo)”.').waitFor();
  const parts = JSON.parse(readFileSync(join(data, 'songs/river-lights-amz-demo-amz-demo.parts.json'), 'utf8'));
  assert.equal(parts.guitar2.capo, 5);
  assert.deepEqual(parts.guitar2.sections.Chorus, { tab: ['e|---3---5---|', 'B|-3---3---3-|'], note: 'let ring' });
  const choAfter = readFileSync(choPath, 'utf8');
  assert.doesNotMatch(choAfter, /e\|---3|let ring|guitar ?2|capo: ?5/i, 'nothing of guitar 2 in the main sheet');
  assert.equal(choAfter.replace(/\s+/g, ' ').length > 0 && (choBefore.match(/\[/g) ?? []).length, (choAfter.match(/\[/g) ?? []).length, 'same chords in the main sheet');
  // The other device plays guitar 2: G shows as D (capo 5), the chorus riff is on its stage; the Mac stays on the main guitar.
  await ipad.locator('.song-card', { hasText: 'River Lights' }).getByRole('button', { name: '▶ Stage' }).click();
  await ipad.getByLabel('Instrument').selectOption('guitar2');
  await ipad.getByText(/Guitar 2 · no capo|Guitar 2 · capo 5/).waitFor();
  assert.match(await ipad.locator('.stage-top .title').innerText(), /Guitar 2 · capo 5/);
  assert.equal(await ipad.locator('[data-chord]').first().getAttribute('data-chord'), 'D');
  await ipad.getByLabel('Guitar 2 riff for Chorus').waitFor();
  await ipad.screenshot({ path: join(shots, 'amz-guitar2-stage.png') });
  await page.getByRole('button', { name: '▶ Stage' }).click();
  await page.locator('main.stage').waitFor();
  assert.equal(await page.locator('[data-chord]').first().getAttribute('data-chord'), 'G', 'the Mac stays on the main guitar');
  assert.equal(await page.getByLabel('Instrument').inputValue(), 'main');
  // Following the Mac keeps guitar 2 on the other device.
  await ipad.getByLabel('Sync').selectOption('follow');
  await page.getByLabel('Sync').selectOption('lead');
  await page.waitForTimeout(800);
  assert.equal(await ipad.locator('[data-chord]').first().getAttribute('data-chord'), 'D', 'still guitar 2 while following');
  await page.getByLabel('Sync').selectOption('off');
  await ipad.getByLabel('Sync').selectOption('off');
  // A bass too: the root of each chord (Cadd9 → C), where it is on the neck, a riff per part.
  await page.getByRole('button', { name: '✎ Edit song' }).click();
  await page.getByRole('tab', { name: /^Bass/ }).click();
  await page.getByRole('button', { name: '+ Add a bass' }).click();
  await page.getByLabel('Bass note for Chorus').fill('eighths on the root');
  await page.getByLabel('Bass tuning').selectOption('B E A D G');
  await page.screenshot({ path: join(shots, 'amz-bass-edit.png') });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved “River Lights (AMZ demo)”.').waitFor();
  const parts2 = JSON.parse(readFileSync(join(data, 'songs/river-lights-amz-demo-amz-demo.parts.json'), 'utf8'));
  assert.deepEqual(parts2.bass, { tuning: 'B E A D G', sections: { Chorus: { note: 'eighths on the root' } } });
  assert.equal(parts2.guitar2.capo, 5, 'guitar 2 kept');
  await ipad.getByLabel('Instrument').selectOption('bass');
  await ipad.getByText(/Bass · B E A D G/).waitFor();
  assert.equal(await ipad.locator('[data-chord]').first().getAttribute('data-chord'), 'G');
  assert.ok(await ipad.locator('[data-chord="C"]').count() > 0, 'Cadd9 shows as C');
  assert.equal(await ipad.locator('[data-chord="Cadd9"]').count(), 0);
  assert.match(await ipad.locator('.bass-diagram svg').first().getAttribute('aria-label'), /^Bass G: string 4, fret 3$/);
  await ipad.getByText('eighths on the root').waitFor();
  await ipad.screenshot({ path: join(shots, 'amz-bass-stage.png') });
  // Keys: each chord as it sounds on a keyboard (G: left G3, right B3 D4 G4), a note for the verse (still in the editor).
  await page.getByRole('tab', { name: /^Keys/ }).click();
  await page.getByRole('button', { name: '+ Add keys' }).click();
  await page.getByLabel('Keys note for Verse 1').fill('pad, soft');
  await page.screenshot({ path: join(shots, 'amz-keys-edit.png') });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved “River Lights (AMZ demo)”.').waitFor();
  const parts3 = JSON.parse(readFileSync(join(data, 'songs/river-lights-amz-demo-amz-demo.parts.json'), 'utf8'));
  assert.deepEqual(parts3.keys, { sections: { 'Verse 1': { note: 'pad, soft' } } });
  assert.ok(parts3.bass && parts3.guitar2, 'bass and guitar 2 kept');
  await ipad.getByLabel('Instrument').selectOption('keys');
  await ipad.locator('.keys-diagram').first().waitFor();
  assert.match(await ipad.locator('.stage-top .title').innerText(), /Keys/);
  assert.ok(await ipad.locator('[data-chord="Cadd9"]').count() > 0, 'keys keep the full chord');
  assert.equal(await ipad.locator('.keys-diagram svg').first().getAttribute('aria-label'), 'Keys G: left G3, right B3 D4 G4');
  await ipad.getByText('pad, soft').waitFor();
  await ipad.screenshot({ path: join(shots, 'amz-keys-stage.png') });
  console.log('✓ keys: added and saved beside the song; the other device shows G on the keyboard (left G3, right B3 D4 G4) and the verse note');
  // Drums: a rock groove for the song with one more kick; the chorus plays four on the floor.
  await page.getByRole('tab', { name: /^Drums/ }).click();
  await page.getByRole('button', { name: '+ Add drums' }).click();
  await page.getByRole('button', { name: 'Kick & (step 6)' }).first().click();
  await page.getByLabel('Chorus has its own groove').check();
  await page.getByLabel('Chorus groove preset').selectOption('floor');
  // Fills: snare to toms at the end of each part, none after the chorus, a crash where a part starts.
  await page.getByLabel('Fill at the end of each part').check();
  await page.getByLabel('Song fill preset').selectOption('toms');
  await page.getByLabel('Crash on the 1 of each new part').check();
  await page.getByLabel('Chorus fill').selectOption('none');
  await page.getByLabel('Ending on the last bar').check();
  await page.getByLabel('Final hit after the last bar').check();
  await page.screenshot({ path: join(shots, 'amz-drums-edit.png') });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved “River Lights (AMZ demo)”.').waitFor();
  const parts4 = JSON.parse(readFileSync(join(data, 'songs/river-lights-amz-demo-amz-demo.parts.json'), 'utf8'));
  assert.equal(parts4.drums.groove.hits.kick, 'x---xx--');
  assert.equal(parts4.drums.grooves.Chorus.name, 'floor');
  assert.equal(parts4.drums.fill.name, 'toms'); assert.equal(parts4.drums.crash, true); assert.deepEqual(parts4.drums.fills, { Chorus: null });
  assert.equal(parts4.drums.ending.name, 'stop'); assert.equal(parts4.drums.endHit, true);
  assert.ok(parts4.keys && parts4.bass && parts4.guitar2, 'other parts kept');
  await ipad.getByLabel('Instrument').selectOption('drums');
  await ipad.locator('.drum-panel').waitFor();
  assert.match(await ipad.locator('.stage-top .title').innerText(), /Drums/);
  assert.equal(await ipad.locator('.drum-panel .drum-grid').first().locator('.dg-cell.on.lane-kick').count(), 3, 'the song groove with the extra kick');
  // The groove through the metronome instead of the click.
  await ipad.getByRole('button', { name: /^More/ }).click();
  await ipad.getByLabel('Metronome sound').selectOption('groove');
  await ipad.getByRole('button', { name: /^More/ }).click();
  await ipad.locator('.main-row button[title="Metronome: drum groove (M)"]').waitFor(); // the label hides on narrow screens; the tooltip says it
  await ipad.keyboard.press('Space');
  await ipad.locator('.drum-panel .dg-count.now').first().waitFor();
  const s1 = await ipad.locator('.drum-panel .dg-count').evaluateAll(els => els.findIndex(e => e.classList.contains('now')));
  await ipad.waitForTimeout(450); // 72 BPM: an eighth is 417 ms
  const s2 = await ipad.locator('.drum-panel .dg-count').evaluateAll(els => els.findIndex(e => e.classList.contains('now')));
  assert.notEqual(s1, s2, `the step moves while playing (${s1} → ${s2})`);
  await ipad.waitForTimeout(1500);
  const hits = await ipad.evaluate(() => globalThis.amzDrumHits ?? {});
  assert.ok(hits.kick > 0 && hits.hh > 0 && hits.sn > 0, `the groove plays kick, hi-hat and snare (${JSON.stringify(hits)})`);
  await ipad.screenshot({ path: join(shots, 'amz-drums-stage.png') });
  await ipad.keyboard.press('Space');
  // Line by line: before a part ends, the fill shows as coming; the next part starts with a crash.
  await ipad.locator('main.stage[data-phase="stopped"]').waitFor();
  let sawFill = false;
  for (let k = 0; k < 12 && !sawFill; k++) {
    await ipad.keyboard.press('ArrowRight'); await ipad.waitForTimeout(150);
    sawFill = /fill/.test(await ipad.locator('.drum-panel').innerText());
  }
  assert.ok(sawFill, 'a fill shows as coming before the part ends');
  await ipad.screenshot({ path: join(shots, 'amz-drums-fill.png') });
  // At the end: the last bar plays the ending, then the final hit.
  await ipad.getByRole('button', { name: 'To the end' }).click();
  await ipad.waitForTimeout(200);
  assert.match(await ipad.locator('.drum-panel').innerText(), /bars? · Ending/, 'the ending shows as coming on the last line');
  await ipad.screenshot({ path: join(shots, 'amz-drums-ending.png') });
  console.log('✓ drums: a groove grid saved beside the song (extra kick, the chorus four on the floor, a fill at the end of each part but the chorus, crash on new parts, an ending and a final hit); the other device shows the groove, the step playing moves, the metronome plays the groove');
  await page.getByRole('button', { name: '← Library' }).click();
  console.log('✓ bass: added and saved beside the song; the other device shows G and C (from Cadd9), G on the neck (5-string: E string, fret 3), the chorus note');
  console.log('✓ guitar 2: capo 5 and a chorus riff saved beside the song (nothing added to the main sheet); the other device shows D for G and the riff, the Mac stays on the main guitar');
}
await ipad.close();

// Practice tools: loop what you select, the row menu, the tuner key, text size per song.
{
  writeFileSync(join(data, 'songs/held-test.cho'), '{time: 4/4}\n{x_bars: 1}\n{start_of_verse: Verse}\n| [G]made up | [C]words here | - |\n| [G]la | [D]la |\n| [G]next | [D]here |\n{end_of_verse}\n');
  await page.locator('.song-card', { hasText: 'Held Test' }).getByRole('button', { name: '▶ Stage' }).click();
  await page.waitForTimeout(500); await page.screenshot({ path: join(shots, 'amz-before-loop.png') });
  // Loop what you select: drag from row 1 bar 2 to row 2 bar 1. It loops and plays at once.
  const barBox = async (r, i) => { const bb = await page.locator(`[data-row="${r}"] [data-bar="${i}"]`).first().boundingBox(); return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }; };
  assert.equal(await page.getByRole('button', { name: /^(🔁 )?Loop/ }).count(), 0, 'no Loop button');
  { const p1 = await barBox(0, 1), p2 = await barBox(1, 0);
    await page.mouse.move(p1.x, p1.y); await page.mouse.down();
    await page.mouse.move((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, { steps: 4 }); await page.mouse.move(p2.x, p2.y, { steps: 4 });
    assert.equal(await page.locator('.sel').count(), 3, 'three bars highlighted while dragging');
    await page.mouse.up(); }
  await page.getByRole('button', { name: 'Stop looping' }).waitFor();
  await page.locator('main.stage[data-phase="playing"], main.stage[data-phase="counting"]').first().waitFor();
  await page.screenshot({ path: join(shots, 'amz-loop-select.png') });
  // The loop is beats 4–16 (3 s at 240 BPM): after 4.5 s it has wrapped and is still inside.
  await page.waitForTimeout(4500);
  { const b = Number(await page.locator('main.stage').getAttribute('data-beat'));
    assert.ok(b >= 4 && b < 16, `looping the selection (beat ${b})`); }
  assert.equal(await page.locator('.sel').count(), 3, 'looped bars stay highlighted');
  // L does nothing now; ✕ ends the loop and stops playing.
  await page.keyboard.press('l'); await page.waitForTimeout(150);
  assert.equal(await page.getByRole('button', { name: 'Stop looping' }).count(), 1);
  await page.getByRole('button', { name: 'Stop looping' }).click({ force: true }); // the page scrolls while playing
  assert.equal(await page.locator('.sel').count(), 0);
  await page.locator('main.stage[data-phase="stopped"]').waitFor(); // ✕ stops playing too
  // iPad: touch and hold a bar, then drag, selects too (row 2 bar 1 → row 3 bar 2); Esc ends the loop.
  { const p1 = await barBox(1, 0), p2 = await barBox(2, 1);
    await page.evaluate(([p1, p2]) => {
      const at = (p, type) => { const t = document.elementFromPoint(p.x, p.y); (type === 'pointerdown' ? t : window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: p.x, clientY: p.y })); };
      at(p1, 'pointerdown');
      return new Promise(res => setTimeout(() => { at(p1, 'pointermove'); at(p2, 'pointermove'); at(p2, 'pointerup'); res(); }, 550));
    }, [p1, p2]); }
  await page.getByRole('button', { name: 'Stop looping' }).waitFor();
  assert.equal(await page.locator('.sel').count(), 4, 'touch selection: 2 + 2 bars');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('button', { name: 'Stop looping' }).count(), 0, 'Esc ends the loop');
  await page.locator('main.stage[data-phase="stopped"]').waitFor(); // and stops playing
  // Row menu: don't play row 2, then play it again (saved in the song).
  await page.getByRole('button', { name: 'Row 2 menu' }).click();
  await page.screenshot({ path: join(shots, 'amz-row-menu.png') });
  assert.equal(await page.locator('.row-menu').getByRole('button', { name: /Loop/ }).count(), 0, 'no loop tiles in the row menu');
  await page.getByRole('button', { name: "Don't play this row" }).click();
  await page.waitForTimeout(400);
  assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\{x_skip\}\n\| \[G\]la/);
  await page.getByRole('button', { name: 'Row 2 menu' }).click();
  await page.getByRole('button', { name: 'Play this row', exact: true }).click();
  await page.waitForTimeout(400);
  assert.doesNotMatch(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /x_skip/);
  // Chord shapes: a barre G for this chord only; then for all songs (clears the song's own), then back to the usual.
  await page.locator('.stage-line').first().locator('.chunk', { hasText: 'made' }).locator('.lyr').click();
  await page.getByRole('group', { name: 'Shape for' }).waitFor();
  await page.screenshot({ path: join(shots, 'amz-shapes.png') });
  // The window grips are on top of everything, the bar menu included.
  const grips = await page.evaluate(() => [...document.querySelectorAll('.win-grip')].map(g => {
    const r = g.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { cls: g.className, w: r.width, h: r.height, onTop: !!hit && g.contains(hit), drag: getComputedStyle(g).getPropertyValue('-webkit-app-region') };
  }));
  assert.equal(grips.length, 2, 'two window grips');
  for (const g of grips) { assert.ok(g.onTop, `${g.cls} not covered`); assert.equal(g.drag, 'drag'); assert.ok(g.w >= 40 && g.h >= 14); }
  await page.getByRole('button', { name: /^G shape \d: barre, fret 3$/ }).click();
  await page.waitForTimeout(400);
  assert.match(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /\| \[G~355433\]made up \| \[C\]words here/);
  assert.equal((readFileSync(join(data, 'songs/held-test.cho'), 'utf8').match(/~355433/g) ?? []).length, 1, 'only this chord');
  await page.keyboard.press('Escape');
  await page.locator('.stage-line').first().locator('[data-chord="G"]').hover();
  await page.locator('.chord-hover svg[aria-label="G: 3 5 5 4 3 3"]').waitFor();
  await page.mouse.move(5, 400);
  // The barre G is marked III next to its name; the other G's are open (no mark). More → Barre marks turns them off.
  assert.equal(await page.locator('.stage-line').first().locator('.barre-mark').innerText(), 'III');
  assert.equal(await page.locator('.barre-mark').count(), 1, 'only the barre G is marked');
  await page.screenshot({ path: join(shots, 'amz-barre-mark.png') });
  await page.getByRole('button', { name: /^More/ }).click();
  await page.getByRole('button', { name: 'Barre marks' }).click();
  assert.equal(await page.locator('.barre-mark').count(), 0, 'barre marks off');
  await page.getByRole('button', { name: 'Barre marks' }).click();
  await page.getByRole('button', { name: /^More/ }).click();
  assert.equal(await page.locator('.barre-mark').count(), 1, 'barre marks back on');
  await page.locator('.stage-line').nth(2).locator('.chunk', { hasText: 'next' }).locator('.lyr').click();
  await page.getByRole('button', { name: 'All songs' }).click();
  await page.getByRole('button', { name: /^G shape \d: barre, fret 3$/ }).click();
  await page.waitForTimeout(400);
  assert.match(readFileSync(join(user, 'settings.json'), 'utf8'), /"shapePrefs": ?\{\s*"E A D G B E": ?\{\s*"G": ?"355433"/);
  assert.doesNotMatch(readFileSync(join(data, 'songs/held-test.cho'), 'utf8'), /~355433/, 'the song’s own choice gives way');
  await page.getByRole('button', { name: /^G shape 1: open$/ }).click();
  await page.waitForTimeout(400);
  assert.doesNotMatch(readFileSync(join(user, 'settings.json'), 'utf8'), /"G": ?"355433"/, 'back to the usual shape');
  await page.keyboard.press('Escape');
  // Chords strip + diagrams are one chord area with one ✕ at its top right, which hides both; More → Show diagrams
  // brings the diagrams back alone (now with their own ✕), and More → All chords the strip.
  await page.getByRole('region', { name: 'All chords in this song' }).waitFor();
  assert.equal(await page.locator('.close-x').count(), 1, 'one close button for the chord area');
  await page.getByRole('button', { name: 'Hide the chords' }).click();
  await page.getByRole('complementary', { name: 'Chord diagrams' }).waitFor({ state: 'detached' });
  await page.getByRole('region', { name: 'All chords in this song' }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /^More/ }).click();
  await page.getByRole('button', { name: 'Show diagrams' }).click();
  await page.getByRole('complementary', { name: 'Chord diagrams' }).waitFor();
  await page.getByRole('button', { name: 'Hide chord diagrams' }).waitFor();
  await page.getByRole('button', { name: 'All chords' }).click();
  await page.getByRole('region', { name: 'All chords in this song' }).waitFor();
  // U hides the tuner strip and shows it again.
  await page.keyboard.press('u');
  await page.getByRole('region', { name: 'Tuner' }).waitFor({ state: 'detached' });
  await page.keyboard.press('u');
  await page.getByRole('region', { name: 'Tuner' }).waitFor();
  // Text size for this song only (More may still be open from above).
  if (!(await page.getByLabel('Text size').isVisible())) await page.getByRole('button', { name: /^More/ }).click();
  await page.getByLabel('Text size').fill('48');
  await page.waitForTimeout(400);
  assert.match(readFileSync(join(user, 'settings.json'), 'utf8'), /"songSizes": ?\{\s*"held-test": ?48/);
  await page.getByRole('button', { name: '↺ Default' }).click();
  await page.waitForTimeout(400);
  assert.doesNotMatch(readFileSync(join(user, 'settings.json'), 'utf8'), /"held-test": ?48/);
  await page.getByRole('button', { name: /^More/ }).click();
  await page.getByRole('button', { name: '← Library' }).click();
  console.log('✓ practice: dragged bars loop at once (mouse and touch hold), ✕ and Esc stop the loop, no Loop button or L, row menu skips and restores a row, a barre G here and for all songs (marked III, the mark can be turned off), window grips on top, diagrams close and come back, U hides and shows the tuner, text size per song');
}

await page.getByRole('button', { name: 'Settings' }).click();
await page.getByLabel(/Serve the songbook on this network/).uncheck();
await app.close();

assert.deepEqual(errors, [], `console errors: ${errors.join('\n')}`);
console.log('SMOKE OK', { data, shots });
