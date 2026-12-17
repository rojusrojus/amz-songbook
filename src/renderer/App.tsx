import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Settings } from '../shared/model';
import { api, isCloud, isDesktop } from './api';
import { needsPassword, signedIn, startCloud } from './cloud/cloudApi';
import { AccessGate, CreatePassword, SignIn } from './cloud/CloudUi';
import { initUsageLog, logView, setUsageEnabled } from './usage';
import { Library } from './views/Library';
import { SongEdit } from './views/SongEdit';
import { Stage } from './views/Stage';
import { TakesView } from './views/TakesView';
import { ChordWheel } from './views/ChordWheel';
import { SettingsView } from './views/SettingsView';

export type Route =
  | { name: 'library' }
  | { name: 'edit'; slug: string | null }
  | { name: 'stage'; slug: string; playlist?: string }
  | { name: 'takes'; slug: string }
  | { name: 'settings' }
  | { name: 'chords'; chord?: string; tuning?: string; back?: Route };

interface Ctx { settings: Settings; update: (p: Partial<Settings>) => Promise<void>; go: (r: Route) => void }
const AppCtx = createContext<Ctx>(null as never);
export const useApp = () => useContext(AppCtx);

const today = () => new Date().toLocaleDateString('en-CA');

let usageStarted = false;

// On an iPad or phone, how the app looks is that device's own (text size, mode, chords, click…); songs, takes and
// the rest are shared with the Mac.
const VIEW_KEYS = ['fontSize', 'songSizes', 'theme', 'stageMode', 'pageLines', 'showChords', 'showDiagrams', 'allChords', 'fill', 'flash', 'click', 'clickVolume', 'lyricsLead', 'showArt', 'artOpacity', 'countIn', 'instrument', 'clickSound', 'barreMarks'] as const;
const localView = (): Partial<Settings> => { if (isDesktop) return {}; try { return JSON.parse(localStorage.getItem('amz-view') ?? '{}'); } catch { return {}; } };
function splitView(p: Partial<Settings>): [Partial<Settings>, Partial<Settings>] {
  if (isDesktop) return [p, {}];
  const shared: Partial<Settings> = {}; const view: Partial<Settings> = {};
  for (const [k, v] of Object.entries(p)) ((VIEW_KEYS as readonly string[]).includes(k) ? view : shared)[k as keyof Settings] = v as never;
  return [shared, view];
}

/**
 * Handles to move the window (the Mac window has no title bar): a grip on the top edge, where a title bar would be,
 * and a pad under the window buttons. Always in the same place, above everything else; hidden in full screen.
 */
function WindowGrips() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!isDesktop) return;
    // Entering or leaving full screen resizes the window: ask the app then (a little later, once it has settled).
    let t = 0;
    const check = () => { window.clearTimeout(t); t = window.setTimeout(() => void api.isFullscreen().then(setFull).catch(() => undefined), 150); };
    check(); window.addEventListener('resize', check);
    return () => { window.clearTimeout(t); window.removeEventListener('resize', check); };
  }, []);
  if (!isDesktop || window.amz?.platform !== 'darwin' || full) return null;
  return <>
    <div className="win-grip top" title="Drag to move the window (double-click to zoom)" aria-hidden="true"><i /></div>
    <div className="win-grip corner" title="Drag to move the window (double-click to zoom)" aria-hidden="true"><i /></div>
  </>;
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [route, setRoute] = useState<Route>({ name: 'library' });
  // Each "new song" is a fresh editor; saving it (new → its slug) keeps the same editor and its "Saved" message.
  const [editSession, setEditSession] = useState(0);
  const go = (r: Route) => { if (r.name === 'edit' && r.slug === null) setEditSession(n => n + 1); setRoute(r); };
  const [error, setError] = useState('');
  // The web app: signed in once on this device, then it syncs in the background.
  const [authed, setAuthed] = useState(!isCloud || signedIn());
  // Subscribers (Google) are checked with YouTube; invited people go straight in (AccessGate).
  const [accessOk, setAccessOk] = useState(!isCloud);
  useEffect(() => { if (isCloud && authed && accessOk) startCloud(); }, [authed, accessOk]);
  // Signed in by the emailed link but left before creating a password: ask again.
  const [askPassword, setAskPassword] = useState(false);
  useEffect(() => { if (isCloud && authed && navigator.onLine) void needsPassword().then(setAskPassword).catch(() => undefined); }, [authed]);

  useEffect(() => {
    api.getSettings().then(async s => {
      // The pre-take checklist resets each session (each new day, or "New session").
      if (s.checklistSession !== today()) s = await api.saveSettings({ checklistSession: today(), checklist: s.checklist.map(c => ({ ...c, done: false })) });
      setSettings({ ...s, ...localView() });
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
    const [shared, view] = splitView(p);
    if (Object.keys(view).length) localStorage.setItem('amz-view', JSON.stringify({ ...localView(), ...view }));
    if (Object.keys(shared).length) { const saved = await api.saveSettings(shared); setSettings({ ...saved, ...localView() }); }
  }, []);

  if (!authed) return <SignIn onDone={() => setAuthed(true)} />;
  if (askPassword) return <CreatePassword onDone={() => setAskPassword(false)} />;
  if (isCloud && !accessOk) return <AccessGate onOk={() => setAccessOk(true)} />;
  if (error) return <main className="page"><p className="error">{error}</p></main>;
  if (!settings) return <main className="page"><p className="muted">Loading…</p></main>;
  return (
    <AppCtx.Provider value={{ settings, update, go }}>
      {route.name === 'library' && <Library />}
      {route.name === 'edit' && <SongEdit key={editSession} slug={route.slug} />}
      {route.name === 'stage' && <Stage key={route.slug} slug={route.slug} playlist={route.playlist} />}
      {route.name === 'takes' && <TakesView slug={route.slug} />}
      {route.name === 'settings' && <SettingsView />}
      {route.name === 'chords' && <ChordWheel key={`${route.chord ?? ''}|${route.tuning ?? ''}`} chord={route.chord} tuning={route.tuning} back={route.back} />}
      <WindowGrips />
    </AppCtx.Provider>
  );
}
