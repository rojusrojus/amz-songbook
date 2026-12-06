import { useEffect, useState } from 'react';
import { cloudStatus, finishLink, needsPassword, onCloudStatus, sendLink, setPassword, signInPassword, signOut, syncNow, type CloudStatus } from './cloudApi';

/** Sign in once on this device: email and password; or an emailed link (first time on the Mac, or a forgotten password). */
export function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState(localStorage.getItem('amz-cloud-email') ?? '');
  const [password, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [create, setCreate] = useState(false);
  useEffect(() => { void finishLink().then(async ok => { if (!ok) return; if (await needsPassword()) setCreate(true); else onDone(); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (create) return <CreatePassword onDone={onDone} />;
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  return (
    <main className="page sign-in">
      <section className="panel">
        <h1>AMZ Songbook</h1>
        <p className="muted">Sign in once on this device. Your songs are then kept here and open with no internet.</p>
        <form onSubmit={e => { e.preventDefault(); void run(async () => { await signInPassword(email, password); onDone(); }); }}>
          <label className="field">Email<input type="email" autoComplete="username" required value={email} disabled={busy} onChange={e => setEmail(e.target.value)} aria-label="Email" /></label>
          <label className="field">Password<input type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={e => setPw(e.target.value)} aria-label="Password" /></label>
          <button className="primary" disabled={busy}>Sign in</button>
        </form>
        <p className="small">First time here, or forgot the password? <button className="link small" disabled={busy || !email.trim()} onClick={() => void run(async () => { await sendLink(email); setMsg('We emailed you a sign-in link. Open it on this device: you will then create your password.'); })}>Email me a sign-in link</button></p>
        {msg && <p className="small" role="status">{msg}</p>}
      </section>
    </main>
  );
}

export function useCloudStatus() {
  const [s, setS] = useState<CloudStatus>(cloudStatus());
  useEffect(() => onCloudStatus(setS), []);
  return s;
}

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
export function statusText(s: CloudStatus) {
  const waiting = s.pending ? ` · ${s.pending} change${s.pending > 1 ? 's' : ''} waiting` : '';
  if (s.state === 'syncing') return 'Syncing…';
  if (s.state === 'offline') return `Offline: everything is on this device${waiting}`;
  if (s.state === 'error') return `Sync problem: ${s.error ?? 'try again'}${waiting}`;
  return s.last ? `Synced ${ago(s.last)}${waiting}` : `Not synced yet${waiting}`;
}

/** A small sync light for the library's top bar. */
export function CloudChip() {
  const s = useCloudStatus();
  const icon = s.state === 'offline' ? '⚡︎' : s.state === 'error' ? '⚠︎' : s.state === 'syncing' ? '↻' : '☁︎';
  return <button className={`cloud-chip ${s.state}`} onClick={() => void syncNow()} aria-label="Sync now" data-tip={statusText(s)}>{icon}</button>;
}

/** Settings → Account on the web app. */
export function AccountPanel() {
  const s = useCloudStatus();
  return (
    <section className="panel">
      <h3>Account</h3>
      <p>Signed in as <strong>{localStorage.getItem('amz-cloud-email') ?? 'you'}</strong>.</p>
      <p className="muted small" role="status" aria-label="Sync status">{statusText(s)}</p>
      <p className="muted small">Every song is kept on this device and opens with no internet. Changes sync when you are online. Finding chords and pictures online is done on the Mac.</p>
      <PasswordForm />
      <div className="row">
        <button onClick={() => void syncNow()} disabled={s.state === 'syncing'}>Sync now</button>
        <button className="danger" onClick={() => { if (confirm(s.pending ? `${s.pending} change(s) have not synced yet and will be lost. Sign out anyway?` : 'Sign out? This device forgets the songs until you sign in again.')) void signOut().then(() => location.reload()); }}>Sign out</button>
      </div>
    </section>
  );
}

/** Set or change the password used on the iPad and iPhone (needs internet). */
function PasswordForm() {
  const [pw, setPw] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  return (
    <form className="row" onSubmit={e => { e.preventDefault(); setBusy(true); setMsg('');
      setPassword(pw).then(() => { setPw(''); setMsg('Password saved: use it to sign in on your iPad and iPhone.'); }).catch(err => setMsg(err instanceof Error ? err.message : String(err))).finally(() => setBusy(false)); }}>
      <input type="password" autoComplete="new-password" minLength={8} required value={pw} onChange={e => setPw(e.target.value)} placeholder="New password (8 or more characters)" aria-label="New password" />
      <button disabled={busy}>Set password</button>
      {msg && <span className="small" role="status" aria-label="Password status">{msg}</span>}
    </form>
  );
}

/** First login (by the emailed link): create the password used from now on, on every device. */
export function CreatePassword({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState(''); const [again, setAgain] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  return (
    <main className="page sign-in">
      <section className="panel">
        <h1>Welcome</h1>
        <p className="muted">Create your password. You will use it with your email to sign in on your iPad and iPhone.</p>
        <form onSubmit={e => { e.preventDefault();
          if (pw !== again) { setMsg('The two passwords are not the same.'); return; }
          setBusy(true); setMsg('');
          setPassword(pw).then(onDone).catch(err => setMsg(err instanceof Error ? err.message : String(err))).finally(() => setBusy(false)); }}>
          <label className="field">New password<input type="password" autoComplete="new-password" minLength={8} required value={pw} onChange={e => setPw(e.target.value)} aria-label="Create password" /></label>
          <label className="field">Again<input type="password" autoComplete="new-password" minLength={8} required value={again} onChange={e => setAgain(e.target.value)} aria-label="Repeat password" /></label>
          <button className="primary" disabled={busy}>Save password and open my songs</button>
        </form>
        {msg && <p className="small" role="status">{msg}</p>}
      </section>
    </main>
  );
}
