import { useEffect, useState } from 'react';
import { AMZ_CHANNEL_URL, AMZ_SUBSCRIBE_URL, checkAccess, loadGoogle, signInGoogle, type Access } from './cloudApi';
import { canCopyDemo, demoCopyText } from '../../shared/demoCopy';
import { copyDemoSongs, cloudStatus, finishLink, inviteLink, isAdmin, listInvitees, needsPassword, onCloudStatus, removeInvitee, sendLink, setPassword, signInPassword, signOut, syncNow, type CloudStatus, type Invitee } from './cloudApi';

/** Sign in once on this device: email and password; or an emailed link (first time on the Mac, or a forgotten password). */
export function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState(localStorage.getItem('amz-cloud-email') ?? '');
  const [password, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [create, setCreate] = useState(false);
  // What happened with Google, shown right under its button (not at the bottom of the page, where nobody sees it).
  const [gBusy, setGBusy] = useState<'' | 'google' | 'checking'>('');
  const [gMsg, setGMsg] = useState<{ kind: 'error' | 'subscribe'; text: string } | null>(null);
  const googleIn = async () => {
    setGMsg(null); setMsg(''); setGBusy('google');
    try {
      const r = await signInGoogle(() => setGBusy('checking'));
      if (r.ok) { onDone(); return; }
      setGMsg({ kind: 'subscribe', text: `This Google account (${r.email}) is not subscribed to AMZ · Acoustic Music Zone yet. Subscribe on YouTube with this same account, then sign in again. Subscribed with another account? Sign in with that one.` });
    } catch (e) { setGMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
    finally { setGBusy(''); }
  };
  useEffect(() => { void finishLink().then(async ok => { if (!ok) return; if (await needsPassword()) setCreate(true); else onDone(); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void loadGoogle().catch(() => undefined); }, []);
  if (create) return <CreatePassword onDone={onDone} />;
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  return (
    <main className="page sign-in">
      <section className="panel">
        <h1>Acoustic Music Zone Songbook</h1>
        <p>A songbook and stage app for musicians: your lyrics and chords in big text, scrolling with the tempo, with chord diagrams and a take log for recording sessions.</p>
        <p className="muted">Sign in once on this device. Your songs are then kept here and open with no internet.</p>
        <div className="google-in">
          <p>Free for subscribers of our YouTube channel <a href={AMZ_CHANNEL_URL} target="_blank" rel="noopener"><strong>AMZ · Acoustic Music Zone</strong></a>. Subscribe, then sign in with that same Google account.</p>
          <div className="row">
            <a className="button youtube" href={AMZ_SUBSCRIBE_URL} target="_blank" rel="noopener">1. Subscribe on YouTube ↗</a>
            <button className="primary google" disabled={busy || !!gBusy} onClick={() => void googleIn()}>{gBusy === 'google' ? 'Waiting for Google…' : gBusy === 'checking' ? 'Checking your subscription…' : '2. Sign in with Google'}</button>
          </div>
          <p className="muted small">Google asks to let the songbook see your YouTube subscriptions. Allow it: we only check that you subscribe to our channel.</p>
          {gBusy === 'google' && <p className="small note" role="status">Google's sign-in window is open. Choose your account there and allow "View your YouTube account". Don't see it? It may be behind this window, or the browser blocked it: allow pop-ups for this site.</p>}
          {gMsg && <div className={`google-msg ${gMsg.kind}`} role="alert">
            <p>{gMsg.text}</p>
            {gMsg.kind === 'subscribe' && <a className="button youtube" href={AMZ_SUBSCRIBE_URL} target="_blank" rel="noopener">Subscribe on YouTube ↗</a>}
          </div>}
        </div>
        <p className="muted small or">Invited by us? Sign in with your email:</p>
        <form onSubmit={e => { e.preventDefault(); void run(async () => { await signInPassword(email, password); onDone(); }); }}>
          <label className="field">Email<input type="email" autoComplete="username" required value={email} disabled={busy} onChange={e => setEmail(e.target.value)} aria-label="Email" /></label>
          <label className="field">Password<input type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={e => setPw(e.target.value)} aria-label="Password" /></label>
          <button className="primary" disabled={busy}>Sign in</button>
        </form>
        <p className="small">First time here, or forgot the password? <button className="link small" disabled={busy || !email.trim()} onClick={() => void run(async () => { await sendLink(email); setMsg('We emailed you a sign-in link. Open it on this device: you will then create your password.'); })}>Email me a sign-in link</button></p>
        {msg && <p className="small" role="status">{msg}</p>}
        <p className="muted small"><a href="/privacy.html" target="_blank" rel="noopener">Privacy</a> · <a href="/terms.html" target="_blank" rel="noopener">Terms</a> · <a href="mailto:vaidasmakselis@gmail.com">Contact</a></p>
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
      <DemoCopy />
      <p className="muted small"><a href="/terms.html" target="_blank" rel="noopener">Terms</a> · <a href="/privacy.html" target="_blank" rel="noopener">Privacy</a></p>
      <div className="row">
        <button onClick={() => void syncNow()} disabled={s.state === 'syncing'}>Sync now</button>
        <button className="danger" onClick={() => { if (confirm(s.pending ? `${s.pending} change(s) have not synced yet and will be lost. Sign out anyway?` : 'Sign out? This device forgets the songs until you sign in again.')) void signOut().then(() => location.reload()); }}>Sign out</button>
      </div>
    </section>
  );
}

/** "Get the demo songs": the owner's Google account only (see src/shared/demoCopy.ts). Same as the Mac's Settings → Account. */
function DemoCopy() {
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  if (!canCopyDemo(localStorage.getItem('amz-cloud-email'))) return null;
  return (
    <div className="demo-copy">
      <p className="muted small">Copy the demo account's songs (the same as your main account's) into this account: new songs are added, changed ones updated, takes and playlists merged. Nothing here is removed.</p>
      <div className="row">
        <button disabled={busy} onClick={() => { setBusy(true); setMsg(''); void copyDemoSongs().then(r => setMsg(demoCopyText(r))).catch(e => setMsg(String(e instanceof Error ? e.message : e))).finally(() => setBusy(false)); }}>
          {busy ? 'Getting the demo songs…' : '⇣ Sync demo songs'}
        </button>
      </div>
      {msg && <p className="small" role="status" aria-label="Demo sync message">{msg}</p>}
    </div>
  );
}

/** Settings → Invites (the owner only): make a sign-in link for someone, send it yourself, see who is in. */
export function InvitesPanel() {
  const [admin, setAdmin] = useState(false);
  const [people, setPeople] = useState<Invitee[] | null>(null);
  const [email, setEmail] = useState(''); const [made, setMade] = useState<{ email: string; link: string } | null>(null);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const refresh = () => listInvitees().then(setPeople).catch(e => setMsg(e instanceof Error ? e.message : String(e)));
  useEffect(() => { void isAdmin().then(a => { setAdmin(a); if (a) void refresh(); }); }, []);
  if (!admin) return null;
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setMsg('Link copied.'); } catch { setMsg('Select the link and copy it.'); } };
  const stateOf = (p: Invitee) => p.hasPassword ? 'In' : p.lastSignIn ? 'Opened the link, no password yet' : 'Invited';
  return (
    <section className="panel invites" aria-label="Invites">
      <h3>Invites</h3>
      <p className="muted small">Only people you invite can have an account. Make a link, then send it to them yourself (message or email). It works once, within 24 hours; they then create a password.</p>
      <form className="row" onSubmit={e => { e.preventDefault(); void run(async () => { const r = await inviteLink(email); setMade(r); setEmail(''); await refresh(); }); }}>
        <input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="Their email" aria-label="Invite email" disabled={busy} />
        <button className="primary" disabled={busy}>Make invite link</button>
      </form>
      {made && <div className="invite-link">
        <p className="small">Link for <strong>{made.email}</strong>:</p>
        <input readOnly value={made.link} aria-label="Invite link" onFocus={e => e.target.select()} />
        <div className="row">
          <button onClick={() => void copy(made.link)}>Copy link</button>
          {'share' in navigator && <button onClick={() => void navigator.share({ title: 'Acoustic Music Zone Songbook', text: 'Your invite to Acoustic Music Zone Songbook (open it on the device you will use):', url: made.link }).catch(() => undefined)}>Share…</button>}
        </div>
      </div>}
      {msg && <p className="small" role="status" aria-label="Invite status">{msg}</p>}
      {people && (people.length ? <ul className="people">
        {people.map(p => <li key={p.id}>
          <span><strong>{p.email}</strong> <span className="muted small">· {stateOf(p)}</span></span>
          <span className="row">
            {!p.hasPassword && <button className="small" disabled={busy} onClick={() => void run(async () => setMade(await inviteLink(p.email)))}>New link</button>}
            <button className="small danger" disabled={busy} onClick={() => { if (confirm(`Remove ${p.email}? Their account and all their songs are deleted for good.`)) void run(async () => { await removeInvitee(p.id); await refresh(); }); }}>Remove</button>
          </span>
        </li>)}
      </ul> : <p className="muted small">Nobody invited yet.</p>)}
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
        <p className="muted small">By going on you agree to the <a href="/terms.html" target="_blank" rel="noopener">terms</a> and <a href="/privacy.html" target="_blank" rel="noopener">privacy notice</a>.</p>
        {msg && <p className="small" role="status">{msg}</p>}
      </section>
    </main>
  );
}

/** After signing in: subscribers are checked with YouTube (every 30 days); invited people go straight in. */
export function AccessGate({ onOk }: { onOk: () => void }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  useEffect(() => { if (access?.member) onOk(); }, [access]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void checkAccess().then(setAccess).catch(e => { setMsg(e instanceof Error ? e.message : String(e)); setAccess({ member: false, reason: 'needs-google' }); }); }, []);
  if (!access) return <main className="page"><p className="muted">Checking your account…</p></main>;
  if (access.member) return null;
  useEffect(() => { void loadGoogle().catch(() => undefined); }, []);
  const google = () => {
    setBusy(true); setMsg('');
    signInGoogle(() => setMsg('Checking your subscription…')).then(async r => {
      setMsg('');
      if (!r.ok) { setAccess({ member: false, reason: 'not-subscribed', email: r.email }); return; }
      setAccess(await checkAccess());
    }).catch(e => setMsg(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const channel = <a href={AMZ_CHANNEL_URL} target="_blank" rel="noopener"><strong>AMZ · Acoustic Music Zone</strong></a>;
  const who = access.email ? <> (<strong>{access.email}</strong>)</> : null;
  return (
    <main className="page sign-in">
      <section className="panel gate">
        <h1>Acoustic Music Zone Songbook</h1>
        {access.reason === 'not-subscribed' ? <>
          <h2>Subscribe to log in</h2>
          <p>The songbook is free for subscribers of our YouTube channel {channel}. This Google account{who} is not subscribed yet.</p>
          <ol className="steps">
            <li>Open our channel and tap <strong>Subscribe</strong>. Use this same Google account.</li>
            <li>Come back here and tap <strong>I subscribed: let me in</strong>.</li>
          </ol>
          <div className="row">
            <a className="button youtube" href={AMZ_SUBSCRIBE_URL} target="_blank" rel="noopener">1. Subscribe on YouTube ↗</a>
            <button className="primary" disabled={busy} onClick={google}>2. I subscribed: let me in</button>
          </div>
          <p className="muted small">Subscribed with a different Google account? Sign out below and sign in with that one.</p>
        </> : access.reason === 'no-permission' ? <>
          <h2>One more tick</h2>
          <p>To check that you subscribe to {channel}, the songbook needs to see your YouTube subscriptions. It only looks for our channel, and changes nothing.</p>
          <ol className="steps">
            <li>Tap <strong>Sign in with Google again</strong>.</li>
            <li>On Google's screen, tick <strong>"View your YouTube account"</strong> and continue.</li>
          </ol>
          <button className="primary" disabled={busy} onClick={google}>Sign in with Google again</button>
        </> : access.reason === 'offline' ? <>
          <p>You are offline. Connect to the internet once so we can check your subscription.</p>
          <button onClick={() => location.reload()}>Try again</button>
        </> : <>
          <h2>Subscribe to log in</h2>
          <p>The songbook is free for subscribers of our YouTube channel {channel}. Sign in with the Google account you subscribe with, and we check it (once a month).</p>
          <div className="row">
            <button className="primary" disabled={busy} onClick={google}>Sign in with Google</button>
            <a className="button youtube" href={AMZ_SUBSCRIBE_URL} target="_blank" rel="noopener">Not subscribed yet? Subscribe ↗</a>
          </div>
        </>}
        {msg && <div className={`google-msg ${msg.startsWith('Checking') ? 'info' : 'error'}`} role="alert"><p>{msg}</p></div>}
        <p className="small"><button className="link small" onClick={() => void signOut().then(() => location.reload())}>Sign out</button> · <a href="/privacy.html" target="_blank" rel="noopener">Privacy</a></p>
      </section>
    </main>
  );
}
