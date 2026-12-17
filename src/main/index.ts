import { app, BrowserWindow, clipboard, dialog, ipcMain, powerMonitor, powerSaveBlocker, screen, shell } from 'electron';
import { appendFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Api, UsageEvent } from '../shared/api';
import { currentPlay, onEvent, publish } from './bus';
import { MacCloud } from './cloud';
import { artworkData, chooseArtwork, findArtwork, forgetArtwork, readChoice } from './artwork';
import { slugify, type Settings, type SongMeta, type Take } from '../shared/model';
import { fetchSheet, searchChords } from './linkImport';
import { migrateSongs } from './migrate';
import { seed } from './seed';
import { ShareServer } from './share';
import { SettingsFile, Store } from './storage';

app.setName('AMZ Songbook');
if (process.env.AMZ_USER_DATA) app.setPath('userData', process.env.AMZ_USER_DATA);

const settingsFile = new SettingsFile(join(app.getPath('userData'), 'settings.json'));
declare const __AMZ_PUBLIC__: boolean;
const PUBLIC_BUILD = typeof __AMZ_PUBLIC__ === 'boolean' && __AMZ_PUBLIC__;
const NO_ONLINE_IMPORT = 'This version does not fetch chord pages. Save the sheet as a text file and use Open file, or paste it.';
const store = () => new Store(settingsFile.read().dataDir);
const rendererRoot = join(__dirname, '../renderer');
let win: BrowserWindow | null = null;
const cloud = new MacCloud(app.getPath('userData'), settingsFile, publish);
let blocker: number | null = null;

// ---- window position memory ----
const winFile = () => join(app.getPath('userData'), 'window.json');
interface WinState { x?: number; y?: number; width: number; height: number; maximized?: boolean }
function readWinState(): WinState {
  try {
    const s = JSON.parse(readFileSync(winFile(), 'utf8')) as WinState;
    const onScreen = s.x === undefined || screen.getAllDisplays().some(d => {
      const b = d.workArea; return s.x! >= b.x - 50 && s.y! >= b.y - 50 && s.x! < b.x + b.width && s.y! < b.y + b.height;
    });
    return onScreen ? s : { width: s.width, height: s.height };
  } catch { return { width: 1280, height: 820 }; }
}
function saveWinState() {
  if (!win || win.isFullScreen()) return;
  const b = win.getNormalBounds();
  writeFileSync(winFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
}

// ---- the API ----
let share: ShareServer;
async function applyShare(s: Settings) {
  try {
    if (s.share) await share.start(s.sharePort); else await share.stop();
    return share.info();
  } catch (e) {
    return share.info(e instanceof Error && /EADDRINUSE/.test(e.message) ? `Port ${s.sharePort} is in use.` : String(e));
  }
}

const handlers: Api = {
  async listSongs() { return store().listSongs(); },
  async getSong(slug) { return store().getSong(slug); },
  async saveSong(meta: SongMeta, cho) {
    // A new song arrives without a slug; it gets one from its title and artist.
    const isNew = !meta.slug;
    const saved = store().saveSong(isNew ? { ...meta, slug: slugify(`${meta.title} ${meta.artist}`) } : meta, cho, isNew);
    publish({ type: 'changed', what: 'song', slug: saved.slug });
    return saved;
  },
  async saveParts(slug, parts) { store().saveParts(slug, parts); publish({ type: 'changed', what: 'song', slug }); },
  async deleteSong(slug) {
    const st = store(); st.deleteSong(slug); forgetArtwork(settingsFile.read().dataDir, slug);
    const pls = st.listPlaylists(); if (pls.some(p => p.slugs.includes(slug))) st.savePlaylists(pls.map(p => ({ ...p, slugs: p.slugs.filter(x => x !== slug) })));
    publish({ type: 'changed', what: 'library', slug });
  },
  async listTakes(slug) { return store().listTakes(slug); },
  async saveTakes(slug, takes: Take[]) { store().saveTakes(slug, takes); publish({ type: 'changed', what: 'library', slug }); },
  async allTakesCsv() { return store().allTakesCsv(); },
  async getSettings() { return settingsFile.read(); },
  async saveSettings(patch) {
    const before = settingsFile.read();
    const next = settingsFile.write(patch);
    if (patch.dataDir && patch.dataDir !== before.dataDir) { seed(store()); migrateSongs(next.dataDir); }
    if (patch.share !== undefined && patch.share !== before.share) await applyShare(next);
    cloud.soon();
    return next;
  },
  async shareInfo() { return share.info(); },
  async fetchLink(url) {
    if (PUBLIC_BUILD) throw new Error(NO_ONLINE_IMPORT);
    if (!settingsFile.read().linkImport) throw new Error('Link import is off. Turn it on in Settings, or paste the sheet.');
    return fetchSheet(url);
  },
  async searchChords(q, want) {
    if (PUBLIC_BUILD) throw new Error(NO_ONLINE_IMPORT);
    if (!settingsFile.read().linkImport) throw new Error('Link import is off. Turn it on in Settings, or paste the sheet.');
    return searchChords(q, want);
  },
  async exportTakes() {
    const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('documents'), 'AMZ takes.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled || !r.filePath) return null;
    writeFileSync(r.filePath, store().allTakesCsv());
    return r.filePath;
  },
  async chooseDataDir() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: settingsFile.read().dataDir });
    if (r.canceled || !r.filePaths[0]) return settingsFile.read();
    return handlers.saveSettings({ dataDir: r.filePaths[0] });
  },
  async showDataFolder() { await shell.openPath(settingsFile.read().dataDir); },
  async setPlaying(playing) {
    if (playing && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
    if (!playing && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  },
  async toggleFullscreen() { if (!win) return false; win.setFullScreen(!win.isFullScreen()); return !win.isFullScreen(); },
  async isFullscreen() { return !!win?.isFullScreen(); },
  async copyText(text) { clipboard.writeText(text); },
  async now() { return Date.now(); },
  async publishPlay(state) { if (state && typeof state.slug === 'string' && typeof state.anchorMs === 'number') publish({ type: 'play', state }); },
  async getPlay() { return currentPlay(); },
  async listPlaylists() { return store().listPlaylists(); },
  async savePlaylists(list) { const r = store().savePlaylists(list); publish({ type: 'changed', what: 'playlists' }); return r; },
  async findArtwork(slug) {
    const st = settingsFile.read();
    if (st.artwork === false) throw new Error('Pictures online are off in Settings.');
    const m = store().readMeta(slug);
    return findArtwork(m.title, m.artist);
  },
  async chooseArtwork(slug, c, index = 0, of = 0) {
    store().readMeta(slug);
    const r = await chooseArtwork(settingsFile.read().dataDir, slug, c, index, of);
    publish({ type: 'changed', what: 'art', slug });
    return r;
  },
  async getArtwork(slug) {
    const dir = settingsFile.read().dataDir;
    const ch = readChoice(dir, slug);
    if (ch?.none) return { none: true as const };
    return artworkData(dir, slug);
  },
  async logEvents(events: UsageEvent[]) {
    const st = settingsFile.read();
    if (st.usageLog === false || !Array.isArray(events) || !events.length) return;
    const file = join(st.dataDir, 'usage-log.jsonl');
    try {
      if (existsSync(file) && statSync(file).size > 5_000_000) renameSync(file, join(st.dataDir, 'usage-log.1.jsonl'));
      const clean = events.slice(0, 500).map(e => JSON.stringify({ t: String(e.t).slice(0, 30), kind: String(e.kind).slice(0, 10), what: String(e.what).slice(0, 80), view: e.view ? String(e.view).slice(0, 20) : undefined, song: e.song ? String(e.song).slice(0, 80) : undefined, ms: typeof e.ms === 'number' ? Math.round(e.ms) : undefined }));
      appendFileSync(file, clean.join('\n') + '\n');
      cloud.logUsage(events.slice(0, 500)); // and to the account (device "mac"), when signed in
    } catch { /* logging must never break the app */ }
  },
  async openExternal(url) { if (/^https?:\/\//.test(url)) await shell.openExternal(url); },
  async cloudStatus() { return cloud.getStatus(); },
  async cloudSignIn(email, password) { return cloud.signIn(String(email), String(password)); },
  async cloudPreview() { return cloud.preview(); },
  async cloudLink() { return cloud.link(); },
  async cloudSyncNow() { await cloud.syncNow(); return cloud.getStatus(); },
  async cloudSignOut() { await cloud.signOut(); },
  async cloudCopyDemo() { return cloud.copyDemo(); },
  async listCovers() { return cloud.covers().catch(() => []); },
  async coversAdmin() { return cloud.coversAdmin(); },
  async addCover(c) { return cloud.addCover(c); },
  async removeCover(id) { await cloud.removeCover(String(id)); },
};
share = new ShareServer(rendererRoot, handlers as unknown as Record<string, (...a: unknown[]) => unknown>);

ipcMain.handle('api', async (_e, method: keyof Api, args: unknown[]) => {
  const fn = handlers[method] as (...a: unknown[]) => Promise<unknown>;
  if (!fn) throw new Error(`Unknown method ${method}`);
  return fn(...args);
});

function createWindow() {
  const s = readWinState();
  win = new BrowserWindow({
    ...s, minWidth: 720, minHeight: 500, title: 'AMZ Songbook', backgroundColor: '#121316', show: false,
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 },
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  if (s.maximized) win.maximize();
  win.once('ready-to-show', () => win?.show());
  for (const ev of ['resize', 'move', 'close'] as const) win.on(ev as 'resize', saveWinState);
  win.on('closed', () => { win = null; });
  const off = onEvent(e => { if (win && !win.isDestroyed()) win.webContents.send('amz-event', e); });
  win.on('closed', () => off());
  win.webContents.setWindowOpenHandler(({ url }) => { void handlers.openExternal(url); return { action: 'deny' }; });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(rendererRoot, 'index.html'));
}

void app.whenReady().then(async () => {
  const s = settingsFile.read();
  seed(new Store(s.dataDir));
  const m = migrateSongs(s.dataDir);
  if (m.converted.length || m.failed.length) console.log('bar notation:', m);
  if (s.share) await applyShare(s);
  createWindow();
  // The account: sync after changes made here (not the ones sync itself brings in), every minute, and on wake.
  onEvent(e => { if (e.type === 'changed') cloud.soon(); else if (e.type === 'play') cloud.sendPlay(e.state); });
  powerMonitor.on('resume', () => void cloud.syncNow());
  cloud.start();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { void share.stop(); app.quit(); });
