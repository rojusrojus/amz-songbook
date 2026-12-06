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
let inflight: Promise<void> | null = null;
export function refreshCovers(): Promise<void> {
  return (inflight ??= api.listCovers().then(set).catch(() => undefined).finally(() => { inflight = null; }));
}

export function useCovers() {
  const [covers, setCovers] = useState<Cover[]>(memo);
  useEffect(() => { listeners.add(setCovers); void refreshCovers(); return () => { listeners.delete(setCovers); }; }, []);
  const add = useCallback(async (c: Parameters<typeof api.addCover>[0]) => { const made = await api.addCover(c); await refreshCovers(); return made; }, []);
  const remove = useCallback(async (id: string) => { await api.removeCover(id); set(memo.filter(c => c.id !== id)); }, []);
  return { covers, add, remove };
}
