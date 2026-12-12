// The web app (iPad, iPhone): the same interface, in cloud mode (this device's store + the account), with a service
// worker that keeps the app itself on the device so it opens with no internet. Deployed to Vercel from dist-web/.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/** sw.js: precaches every file of this build; a new build gets a new cache and the old one is dropped. */
function serviceWorker(): Plugin {
  return {
    name: 'amz-service-worker',
    apply: 'build',
    generateBundle(_o, bundle) {
      const files = ['/', ...Object.keys(bundle).map(f => `/${f}`), '/manifest.webmanifest', '/icon-64.png', '/icon-180.png', '/icon-192.png', '/icon-512.png'];
      const version = createHash('sha256').update(files.join('\n') + Object.values(bundle).map(b => ('code' in b ? b.code : String(b.source))).join('')).digest('hex').slice(0, 12);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: SW.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)) });
    },
  };
}

const SW = `// AMZ Songbook: keeps the app on this device (songs are in IndexedDB, synced by the app itself).
const CACHE = 'amz-__VERSION__';
const FILES = __FILES__;
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('amz-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // the account (Supabase) goes straight to the network
  if (req.mode === 'navigate' && url.pathname.endsWith('.html') && url.pathname !== '/index.html') {
    e.respondWith(fetch(req).catch(() => caches.match(req, { ignoreVary: true }))); // other pages (terms, privacy)
    return;
  }
  if (req.mode === 'navigate') {
    // The page: the newest when online (within 3 s), else the one kept on the device.
    e.respondWith(Promise.race([fetch(req), new Promise((_, no) => setTimeout(no, 3000))])
      .then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put('/', copy)); return r; })
      .catch(() => caches.match('/', { ignoreVary: true })));
    return;
  }
  e.respondWith(caches.match(req, { ignoreVary: true }).then(hit => hit || fetch(req)));
});
`;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, 'VITE_');
  const supa = env.VITE_SUPABASE_URL ?? '';
  return {
    root: resolve(__dirname, 'src/renderer'),
    envDir: __dirname,
    base: '/',
    define: { 'import.meta.env.VITE_CLOUD': JSON.stringify('1') },
    plugins: [react(), serviceWorker(), {
      name: 'amz-csp',
      // The page may talk to the account (and its live channel), and load Google's sign-in (its script and window).
      transformIndexHtml: html => html.replace("default-src 'self';", "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com;")
        .replace("connect-src 'self'", `connect-src 'self' ${supa} ${supa.replace(/^https:/, 'wss:')} https://accounts.google.com/gsi/`)
        .replace("style-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style"),
    }],
    build: { outDir: resolve(__dirname, 'dist-web'), emptyOutDir: true },
  };
});
