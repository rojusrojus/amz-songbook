// AMZ covers on this device: the last list seen is kept (so the tab and the stage link work offline), refreshed when
// a screen that shows them opens.
import { useCallback, useEffect, useState } from 'react';
import type { Cover } from '../shared/covers';
import { api } from './api';

const KEY = 'amz-covers';
const kept = (): Cover[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Cover[]; } catch { return []; } };
let memo: Cover[] = kept();
const listeners = new Set<(c: Cover[]) => void>();
const set = (c: Cover[]) => { memo = c; localStorage.setItem(KEY, JSON.stringify(c)); for (const f of listeners) f(c); };
// Why the list could not be refreshed (signed out, sign-in ended), shown on the Covers page; offline is not news.
let problem = '';
const problemListeners = new Set<(p: string) => void>();
const setProblem = (p: string) => { problem = p; for (const f of problemListeners) f(p); };
let inflight: Promise<void> | null = null;
export function refreshCovers(): Promise<void> {
  return (inflight ??= api.listCovers().then(c => { set(c); setProblem(''); })
    .catch(e => setProblem(typeof navigator !== 'undefined' && !navigator.onLine ? '' : String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
    .finally(() => { inflight = null; }));
}

export function useCovers() {
  const [covers, setCovers] = useState<Cover[]>(memo);
  const [error, setError] = useState(problem);
  useEffect(() => {
    listeners.add(setCovers); problemListeners.add(setError); void refreshCovers();
    return () => { listeners.delete(setCovers); problemListeners.delete(setError); };
  }, []);
  const add = useCallback(async (c: Parameters<typeof api.addCover>[0]) => { const made = await api.addCover(c); await refreshCovers(); return made; }, []);
  const remove = useCallback(async (id: string) => { await api.removeCover(id); set(memo.filter(c => c.id !== id)); }, []);
  return { covers, error, add, remove };
}
