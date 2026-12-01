// Renders build/icon.svg with Electron and writes icon.png (1024), icon.icns (iconutil) and icon.ico,
// plus the iPad/web icons in src/renderer/public. Run: npm run icons
import { app, BrowserWindow, nativeImage } from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(root, 'build/icon.svg'), 'utf8');

app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  win.webContents.setZoomFactor(1);
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="1024" height="1024" ')}</body></html>`));
  await new Promise(r => setTimeout(r, 400));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  const full = img.getSize().width === 1024 ? img : img.resize({ width: 1024, height: 1024, quality: 'best' });
  const png = (s) => (s === 1024 ? full : full.resize({ width: s, height: s, quality: 'best' })).toPNG();
  writeFileSync(join(root, 'build/icon.png'), png(1024));

  const set = join(root, 'build/icon.iconset'); rmSync(set, { recursive: true, force: true }); mkdirSync(set);
  for (const s of [16, 32, 128, 256, 512]) { writeFileSync(join(set, `icon_${s}x${s}.png`), png(s)); writeFileSync(join(set, `icon_${s}x${s}@2x.png`), png(s * 2)); }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', join(root, 'build/icon.icns')]);
  rmSync(set, { recursive: true, force: true });

  const pngToIco = (await import('png-to-ico')).default;
  writeFileSync(join(root, 'build/icon.ico'), await pngToIco([16, 24, 32, 48, 64, 128, 256].map(s => png(s))));

  const pub = join(root, 'src/renderer/public'); mkdirSync(pub, { recursive: true });
  for (const s of [64, 180, 192, 512]) writeFileSync(join(pub, `icon-${s}.png`), png(s));
  console.log('icons written');
  app.quit();
});
