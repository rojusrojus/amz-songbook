import type { Api } from '../shared/api';

declare global { interface Window { amz?: { call: (m: string, a: unknown[]) => Promise<unknown>; platform: string; onEvent?: (f: (e: unknown) => void) => () => void } } }

/** True inside the desktop app; false in Safari on the iPad (served over home Wi-Fi). */
export const isDesktop = typeof window !== 'undefined' && !!window.amz;

async function remote(method: string, args: unknown[]) {
  const res = await fetch(`/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body;
}

export const api = new Proxy({} as Api, {
  get: (_t, method: string) => (...args: unknown[]) => (isDesktop ? window.amz!.call(method, args) : remote(method, args)),
});
