// Events for every open screen: the Mac window (IPC) and devices on the Wi-Fi (server-sent events on /events).
import type { ServerResponse } from 'node:http';
import type { PlayState, SyncEvent } from '../shared/sync';

type Listener = (e: SyncEvent) => void;
const listeners = new Set<Listener>();
const streams = new Set<ServerResponse>();
let lastPlay: PlayState | null = null;

export function onEvent(f: Listener) { listeners.add(f); return () => listeners.delete(f); }

export function publish(e: SyncEvent) {
  if (e.type === 'play') {
    if (lastPlay && e.state.seq < lastPlay.seq && e.state.leader === lastPlay.leader) return; // stale
    lastPlay = e.state;
  }
  for (const f of listeners) { try { f(e); } catch { /* a closed window */ } }
  const line = `data: ${JSON.stringify(e)}\n\n`;
  for (const r of streams) r.write(line);
}

export const currentPlay = () => lastPlay;

/** A device on the Wi-Fi listening for events (kept open; a comment every 20 s keeps it alive). */
export function addStream(res: ServerResponse) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  res.write(': hello\n\n');
  if (lastPlay) res.write(`data: ${JSON.stringify({ type: 'play', state: lastPlay })}\n\n`);
  streams.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
  res.on('close', () => { clearInterval(ping); streams.delete(res); });
}
