// "Share on home Wi-Fi": serves the same interface on the local network while the app is open.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import QRCode from 'qrcode';
import { REMOTE_METHODS, type ShareInfo } from '../shared/api';
import { addStream } from './bus';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) {
    if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
  }
  // Home networks first (192.168.x, 10.x), then the rest.
  return out.sort((a, b) => Number(!/^(192\.168|10\.)/.test(a)) - Number(!/^(192\.168|10\.)/.test(b)));
}

type Handler = (...args: unknown[]) => unknown;

export class ShareServer {
  private server: Server | null = null;
  private port = 0;
  constructor(private root: string, private handlers: Record<string, Handler>) {}

  async start(port: number): Promise<void> {
    if (this.server) return;
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://x');
        if (url.pathname === '/events' && req.method === 'GET') { addStream(res); return; }
        if (url.pathname.startsWith('/api/')) {
          const method = url.pathname.slice(5);
          if (req.method !== 'POST' || !REMOTE_METHODS.includes(method as never)) { res.writeHead(404).end(); return; }
          let body = '';
          for await (const chunk of req) { body += chunk; if (body.length > 2_000_000) { res.writeHead(413).end(); return; } }
          const args = body ? JSON.parse(body) : [];
          const result = await this.handlers[method](...(Array.isArray(args) ? args : []));
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result ?? null));
          return;
        }
        const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '') || 'index.html';
        let file = join(this.root, rel);
        if (!file.startsWith(this.root + sep) && file !== this.root) { res.writeHead(403).end(); return; }
        if (!existsSync(file) || statSync(file).isDirectory()) file = join(this.root, 'index.html');
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        createReadStream(file).pipe(res);
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e instanceof Error ? e.message : 'error' }));
      }
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '0.0.0.0', () => resolve()); });
    this.server = server; this.port = port;
  }

  async stop() {
    const s = this.server; this.server = null;
    if (s) await new Promise<void>(r => s.close(() => r()));
  }

  async info(error?: string): Promise<ShareInfo> {
    if (!this.server) return { on: false, urls: [], qr: null, error };
    const urls = lanAddresses().map(a => `http://${a}:${this.port}/`);
    // Standard 4-module quiet zone and medium error correction: easier for a camera to lock on to a screen.
    const qr = urls[0] ? await QRCode.toDataURL(urls[0], { margin: 4, width: 640, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } }) : null;
    return { on: true, urls, qr, error };
  }
}
