import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Settings } from '../shared/model';
import { api } from './api';
import { initUsageLog, logView, setUsageEnabled } from './usage';
import { Library } from './views/Library';
import { SongEdit } from './views/SongEdit';
import { Stage } from './views/Stage';
import { TakesView } from './views/TakesView';
import { SettingsView } from './views/SettingsView';

export type Route =
  | { name: 'library' }
  | { name: 'edit'; slug: string | null }
  | { name: 'stage'; slug: string; playlist?: string }
  | { name: 'takes'; slug: string }
  | { name: 'settings' };

interface Ctx { settings: Settings; update: (p: Partial<Settings>) => Promise<void>; go: (r: Route) => void }
const AppCtx = createContext<Ctx>(null as never);
export const useApp = () => useContext(AppCtx);

const today = () => new Date().toLocaleDateString('en-CA');

let usageStarted = false;

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [route, setRoute] = useState<Route>({ name: 'library' });
  const [error, setError] = useState('');

  useEffect(() => {
    api.getSettings().then(async s => {
      // The pre-take checklist resets each session (each new day, or "New session").
      if (s.checklistSession !== today()) s = await api.saveSettings({ checklistSession: today(), checklist: s.checklist.map(c => ({ ...c, done: false })) });
      setSettings(s);
    }).catch(e => setError(String(e)));
  }, []);

  useEffect(() => { if (settings) document.documentElement.dataset.theme = settings.theme; }, [settings?.theme]);
  useEffect(() => {
    if (!settings) return;
    setUsageEnabled(settings.usageLog !== false);
    if (!usageStarted) { usageStarted = true; initUsageLog(); }
  }, [settings?.usageLog, settings !== null]);
  useEffect(() => { logView(route.name, 'slug' in route ? route.slug : null); }, [route]);

  const update = useCallback(async (p: Partial<Settings>) => {
    setSettings(s => (s ? { ...s, ...p } : s));
    setSettings(await api.saveSettings(p));
  }, []);

  if (error) return <main className="page"><p className="error">{error}</p></main>;
  if (!settings) return <main className="page"><p className="muted">Loading…</p></main>;
  return (
    <AppCtx.Provider value={{ settings, update, go: setRoute }}>
      {route.name === 'library' && <Library />}
      {route.name === 'edit' && <SongEdit slug={route.slug} />}
      {route.name === 'stage' && <Stage key={route.slug} slug={route.slug} playlist={route.playlist} />}
      {route.name === 'takes' && <TakesView slug={route.slug} />}
      {route.name === 'settings' && <SettingsView />}
    </AppCtx.Provider>
  );
}
