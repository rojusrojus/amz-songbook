import type { Api } from '../shared/api';
import { cloudApi } from './cloud/cloudApi';

declare global { interface Window { amz?: { call: (m: string, a: unknown[]) => Promise<unknown>; platform: string; onEvent?: (f: (e: unknown) => void) => () => void } } }

/** True inside the desktop app; false in Safari on the iPad (the Mac's Wi-Fi page, or the web app). */
export const isDesktop = typeof window !== 'undefined' && !!window.amz;

async function remote(method: string, args: unknown[]) {
  const res = await fetch(`/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body;
}

/** The web app (Vercel): this device's store, synced with the account. Off in the desktop app and the Mac's Wi-Fi page. */
export const isCloud = !isDesktop && import.meta.env.VITE_CLOUD === '1';
/** Fetching chord pages from the web (Ultimate Guitar): only in the owner's own Mac build, never in a build given to others. */
export const onlineImport = !isCloud && import.meta.env.VITE_PUBLIC_BUILD !== '1';

export const api = new Proxy({} as Api, {
  get: (_t, method: string) => (...args: unknown[]) => (isDesktop ? window.amz!.call(method, args)
    : isCloud ? (cloudApi as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](...args)
    : remote(method, args)),
});
