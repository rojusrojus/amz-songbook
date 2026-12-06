// This device's side of syncing: events from the Mac (live updates, the leader's playback), the Mac's clock, and
// this device's role (off / lead / follow), remembered on the device.
import { useEffect, useState } from 'react';
import { clockOffset, deviceName, type SyncEvent } from '../shared/sync';
import { api, isCloud, isDesktop } from './api';
import { onCloudEvent } from './cloud/cloudApi';

type Listener = (e: SyncEvent) => void;
const listeners = new Set<Listener>();
let started = false;

function start() {
  if (started) return; started = true;
  const deliver = (e: SyncEvent) => { for (const f of listeners) f(e); };
  if (isDesktop) window.amz?.onEvent?.(e => deliver(e as SyncEvent));
  else if (isCloud) onCloudEvent(deliver);
  else if (typeof EventSource !== 'undefined') {
    const es = new EventSource('/events'); // reconnects by itself
    es.onmessage = m => { try { deliver(JSON.parse(m.data)); } catch { /* ignore */ } };
  }
  void calibrate(); window.setInterval(() => void calibrate(), 30_000);
}

export function subscribe(f: Listener): () => void { start(); listeners.add(f); return () => { listeners.delete(f); }; }
export function useSyncEvents(f: Listener, deps: unknown[]) {
  useEffect(() => subscribe(f), deps); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---- the Mac's clock ----
let offset = 0; let rtt = Infinity;
async function calibrate() {
  const samples: [number, number, number][] = [];
  for (let i = 0; i < 7; i++) {
    const t0 = Date.now();
    try { const mac = await api.now(); samples.push([t0, mac, Date.now()]); } catch { return; }
  }
  const r = clockOffset(samples);
  if (r.rtt <= rtt * 2 || !Number.isFinite(rtt)) { offset = r.offset; rtt = r.rtt; }
}
/** Now on the Mac's clock (ms). */
export const macNow = () => Date.now() + offset;
/** Mac time of a performance.now() moment on this device. */
export const macTimeOf = (perf: number) => macNow() - (performance.now() - perf);

// ---- role ----
export type SyncRole = 'off' | 'lead' | 'follow';
const ROLE_KEY = 'amz-sync-role';
const roleListeners = new Set<(r: SyncRole) => void>();
export const syncRole = (): SyncRole => (localStorage.getItem(ROLE_KEY) as SyncRole) || 'off';
export function setSyncRole(r: SyncRole) { localStorage.setItem(ROLE_KEY, r); for (const f of roleListeners) f(r); }
export function useSyncRole(): [SyncRole, (r: SyncRole) => void] {
  const [r, setR] = useState(syncRole());
  useEffect(() => { start(); roleListeners.add(setR); return () => { roleListeners.delete(setR); }; }, []);
  return [r, setSyncRole];
}
export const thisDevice = () => {
  let n = localStorage.getItem('amz-device');
  if (!n) { n = `${deviceName(navigator.userAgent, isDesktop)}-${Math.random().toString(36).slice(2, 6)}`; localStorage.setItem('amz-device', n); }
  return n;
};
