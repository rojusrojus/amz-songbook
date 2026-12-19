import { useEffect, useState } from 'react';
import type { CloudLinkPreview, MacCloudStatus } from '../../shared/api';
import { api } from '../api';
import { canCopyDemo, demoCopyText } from '../../shared/demoCopy';

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
function macStatusText(s: MacCloudStatus) {
  const waiting = s.pending ? ` · ${s.pending} change${s.pending > 1 ? 's' : ''} waiting` : '';
  if (s.state === 'syncing') return 'Syncing…';
  if (s.state === 'offline') return `Offline: changes wait on this Mac${waiting}`;
  if (s.state === 'error') return `Sync problem: ${s.error ?? 'try again'}${waiting}`;
  return s.last ? `Synced ${ago(s.last)}${waiting}` : `Not synced yet${waiting}`;
}

/** Settings → Account in the Mac app: the same account as the iPad and iPhone; the songs folder stays the source here. */
export function MacAccountPanel() {
  const [s, setS] = useState<MacCloudStatus | null>(null);
  const [preview, setPreview] = useState<CloudLinkPreview | null>(null);
  const [email, setEmail] = useState(''); const [pw, setPw] = useState('');
  useEffect(() => { if (s?.signedOut && s.email && !email) setEmail(s.email); }, [s?.signedOut, s?.email]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const refresh = () => api.cloudStatus().then(setS).catch(() => undefined);
  useEffect(() => { void refresh(); const t = window.setInterval(() => void refresh(), 2000); return () => window.clearInterval(t); }, []);
  useEffect(() => { if (s?.email && !s.linked && !preview) void api.cloudPreview().then(setPreview).catch(e => setMsg(String(e instanceof Error ? e.message : e))); }, [s?.email, s?.linked]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s?.configured) return null;
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f(); } catch (e) { setMsg(String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method 'api': (Error: )?/, '')); } finally { setBusy(false); void refresh(); } };

  return (
    <section className="panel">
      <h3>Account</h3>
      {(!s.email || s.signedOut) && <>
        {s.signedOut
          ? <p className="error" role="alert" aria-label="Sign-in ended">Your sign-in on this Mac has ended, so nothing syncs and AMZ covers can't load. Sign in again: this Mac stays linked, and changes made here go up then.</p>
          : <p className="muted small">Sign in with the email and password you use on the iPad and iPhone. This Mac's songs then sync with them. Forgot the password? Use "Email me a sign-in link" on amz-songbook.vercel.app.</p>}
        <form className="row" onSubmit={e => { e.preventDefault(); void run(async () => { setPreview(await api.cloudSignIn(email, pw)); setPw(''); }); }}>
          <input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" aria-label="Account email" />
          <input type="password" autoComplete="current-password" required value={pw} onChange={e => setPw(e.target.value)} placeholder="Password" aria-label="Account password" />
          <button className="primary" disabled={busy}>Sign in</button>
        </form>
      </>}
      {s.email && !s.signedOut && !s.linked && <>
        <p>Signed in as <strong>{s.email}</strong>. This Mac is not syncing yet.</p>
        {preview ? <div role="status" aria-label="Link preview">
          <ul className="small">
            <li>The same here and in the account: <strong>{preview.same}</strong> songs</li>
            <li>Only on this Mac: <strong>{preview.onlyMac}</strong> (they go to the account)</li>
            <li>Only in the account: <strong>{preview.onlyAccount}</strong> (they come to this Mac)</li>
            <li>Different: <strong>{preview.differ}</strong> (the account's version comes here; this Mac's is kept too, as "… (other copy)")</li>
          </ul>
          <p className="muted small">Takes and playlists from both are kept. A backup of the songs folder is made first.</p>
        </div> : <p className="muted small">Comparing this Mac's songs with the account…</p>}
        <div className="row">
          <button className="primary" disabled={busy || !preview} onClick={() => void run(async () => { const b = await api.cloudLink(); setPreview(null); setMsg(`Linked. Backup: ${b}`); })}>Link this Mac</button>
          <button disabled={busy} onClick={() => void run(async () => { await api.cloudSignOut(); setPreview(null); })}>Sign out</button>
        </div>
      </>}
      {s.email && !s.signedOut && s.linked && <>
        <p>Signed in as <strong>{s.email}</strong>. This Mac's songs sync with your iPad and iPhone.</p>
        <p className="muted small" role="status" aria-label="Mac sync status">{macStatusText(s)}</p>
        <div className="row">
          <button disabled={busy || s.state === 'syncing'} onClick={() => void run(async () => { setS(await api.cloudSyncNow()); })}>Sync now</button>
          {/* The owner's Google account only (see src/shared/demoCopy.ts); the same button as the web app's Settings → Account. */}
          {canCopyDemo(s.email) && <button disabled={busy} onClick={() => void run(async () => { setMsg(demoCopyText(await api.cloudCopyDemo())); })} data-tip="Copy the demo account's songs into this account (nothing here is removed)">⇣ Sync demo songs</button>}
          <button className="danger" disabled={busy} onClick={() => { if (confirm('Stop syncing this Mac? Your songs stay in the songs folder.')) void run(() => api.cloudSignOut()); }}>Sign out</button>
        </div>
      </>}
      {/* Same links as the web app's Settings → Account (keep the two in step). */}
      <p className="muted small"><a href="https://amz-songbook.vercel.app/terms.html" target="_blank" rel="noopener">Terms</a> · <a href="https://amz-songbook.vercel.app/privacy.html" target="_blank" rel="noopener">Privacy</a></p>
      {msg && <p className="small" role="status" aria-label="Account message">{msg}</p>}
    </section>
  );
}
