import { useEffect, useState } from 'react';
import type { ShareInfo } from '../../shared/api';
import { api, isCloud, isDesktop, onlineImport } from '../api';
import { AccountPanel, InvitesPanel } from '../cloud/CloudUi';
import { MacAccountPanel } from '../cloud/MacAccount';
import { useApp } from '../App';
import { Checklist } from './Checklist';

export function SettingsView() {
  const { settings: s, update, go } = useApp();
  const [share, setShare] = useState<ShareInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [bigQr, setBigQr] = useState(false);

  useEffect(() => { void api.shareInfo().then(setShare); }, [s.share]);

  async function toggleShare(on: boolean) {
    setBusy(true);
    try { await update({ share: on }); setShare(await api.shareInfo()); } finally { setBusy(false); }
  }

  return (
    <main className="page settings">
      <header className="topbar">
        <button onClick={() => go({ name: 'library' })}>← Library</button>
        <h1>Settings</h1><span />
      </header>

      {isCloud && <AccountPanel />}
      {isCloud && <InvitesPanel />}
      {isDesktop && <MacAccountPanel />}
      {!isCloud && <section className="panel">
        <h3>Songs folder</h3>
        <p><code>{s.dataDir}</code></p>
        <p className="muted small">Plain files: songs/&lt;song&gt;.cho (ChordPro) + .json (details), takes/&lt;song&gt;.csv. Safe to keep in git or Dropbox.</p>
        {isDesktop && <div className="row"><button onClick={() => void api.chooseDataDir().then(n => update({ dataDir: n.dataDir }))}>Choose folder…</button><button onClick={() => void api.showDataFolder()}>Show in Finder</button></div>}
      </section>}

      {isDesktop && <section className="panel">
        <h3>Share on home Wi-Fi</h3>
        <label className="toggle"><input type="checkbox" disabled={busy || !isDesktop} checked={s.share} onChange={e => void toggleShare(e.target.checked)} /> Serve the songbook on this network (iPad on the music stand)</label>
        <p className="muted small">Works only while this app is open. Anyone on your home Wi-Fi can open it; turn it off on other networks.</p>
        {share?.error && <p className="error">{share.error}</p>}
        {share?.on && <div className="share">
          {share.qr && <div className="qr-box">
            <img src={share.qr} alt="QR code for the songbook address" width={260} height={260} />
            <button className="small" onClick={() => setBigQr(true)}>Show large QR</button>
          </div>}
          <div>
            {share.urls.map(u => <p key={u}><code className="big">{u}</code></p>)}
            {!share.urls.length && <p className="error">No network address found. Is Wi-Fi on?</p>}
            <p className="small">On the iPad: open the Camera, point it at the code from about 30 cm, and tap the yellow link that appears (it does not open by itself). Or type the address above into Safari. Then Share → Add to Home Screen.
              Safari can’t keep the screen awake over home Wi-Fi, so set Settings → Display &amp; Brightness → Auto-Lock → Never while you record.</p>
          </div>
        </div>}
      </section>}

      <section className="panel">
        <h3>Stage</h3>
        <div className="meta-grid">
          <label>Theme<select value={s.theme} onChange={e => void update({ theme: e.target.value as 'dark' | 'light' })}><option value="dark">Dark (fireplace)</option><option value="light">Light</option></select></label>
          <label>Default mode<select value={s.stageMode} onChange={e => void update({ stageMode: e.target.value as 'scroll' | 'page' })}><option value="scroll">Scroll</option><option value="page">Page (no scrolling)</option></select></label>
          <label>Page mode lines<select value={s.pageLines} onChange={e => void update({ pageLines: Number(e.target.value) as 2 | 4 })}><option value={2}>2</option><option value={4}>4</option></select></label>
          <label>Text size (follows the window)<input type="range" min={32} max={128} step={4} value={s.fontSize} onChange={e => void update({ fontSize: Number(e.target.value) })} /><output>{Math.round((s.fontSize / 64) * 100)}%</output></label>
          <label className="check"><input type="checkbox" checked={s.showChords} onChange={e => void update({ showChords: e.target.checked })} /> Show chords over lyrics</label>
          <label className="check"><input type="checkbox" checked={s.showDiagrams} onChange={e => void update({ showDiagrams: e.target.checked })} /> Show chord diagrams</label>
          <label className="check"><input type="checkbox" checked={s.countIn} onChange={e => void update({ countIn: e.target.checked })} /> One-bar count-in</label>
          <label className="check"><input type="checkbox" checked={s.click} onChange={e => void update({ click: e.target.checked })} /> Metronome click (M on the stage mutes it)</label>
          <label className="check"><input type="checkbox" checked={s.fill} onChange={e => void update({ fill: e.target.checked })} /> Lyrics fill (karaoke highlight on the active line; scrolling works either way)</label>
          <label className="check"><input type="checkbox" checked={s.flash} onChange={e => void update({ flash: e.target.checked })} /> Beat flash (the stage frame flashes on every beat, stronger on beat 1)</label>
          <label>Lyrics ahead of the beat: {s.lyricsLead ?? 200} ms<input type="range" min={0} max={600} step={25} value={s.lyricsLead ?? 200} onChange={e => void update({ lyricsLead: Number(e.target.value) })} /><small className="muted">The words, highlight and chord diagrams run this much early so you read before you sing; the click stays on the beat.</small></label>
          <label>Metronome volume<input type="range" min={0.05} max={1} step={0.05} value={s.clickVolume ?? 0.6} onChange={e => void update({ clickVolume: Number(e.target.value) })} /></label>
          <label className="check"><input type="checkbox" checked={s.autoTake} onChange={e => void update({ autoTake: e.target.checked })} /> Start a take when I press Play from the top</label>
          <label className="check"><input type="checkbox" checked={s.usageLog !== false} onChange={e => void update({ usageLog: e.target.checked })} /> {isCloud ? 'Share a usage log with AMZ (buttons and views used, errors; never lyrics, typed text or song names) so the app can be improved.' : 'Keep a usage log on this Mac (buttons and views used, errors; never lyrics) so the app can be improved. File: usage-log.jsonl in the data folder.'}</label>
        </div>
        <p className="muted small">Keys: Space play/pause · ←/→ or PageUp/PageDown (pedal) line · ↑/↓ tempo · M metronome · −/+ transpose · R restart · F fullscreen · Esc stop.</p>
      </section>

      {onlineImport && <section className="panel">
        <h3>Link import</h3>
        <label className="toggle"><input type="checkbox" checked={s.linkImport} onChange={e => void update({ linkImport: e.target.checked })} /> Allow fetching one song page from a link</label>
        <p className="muted small">Chord sites (Ultimate Guitar included) have no public API and their terms may not allow automated fetching. This only fetches the single page you paste, when you press Fetch, and may stop working. Pasting the sheet always works.</p>
      </section>}

      <Checklist />
      {/* The same on the web and the Mac: the end of Settings, where people look for it. */}
      <p className="muted small settings-footer">Acoustic Music Zone Songbook · <a href="https://amz-songbook.vercel.app/privacy.html" target="_blank" rel="noopener">Privacy</a> · <a href="https://amz-songbook.vercel.app/terms.html" target="_blank" rel="noopener">Terms</a></p>
      {bigQr && share?.qr && (
        <div className="qr-full" role="dialog" aria-label="Large QR code" onClick={() => setBigQr(false)}>
          <img src={share.qr} alt="QR code for the songbook address" />
          <p><code className="big">{share.urls[0]}</code></p>
          <button onClick={() => setBigQr(false)}>Close</button>
        </div>
      )}
    </main>
  );
}
