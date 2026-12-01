# AMZ Songbook

Performance teleprompter + take log for **AMZ · Acoustic Music Zone**. Big lyrics with chords over the right
syllables, a tempo-driven karaoke fill, chord diagrams for the song's tuning and capo, and a take log whose
timestamps match the camera and DAW files. No recording, no accounts, no cloud.

## Use
- Double-click **AMZ Songbook** on the Desktop (or in Applications).
- Songs live in `~/AMZ-Songbook/` (change it in Settings):
  `songs/<slug>.cho` (ChordPro), `songs/<slug>.json` (details), `takes/<slug>.csv` (take log).
- **+ New song** → paste a chord sheet copied from any site → *Convert to ChordPro* → check the preview → *Save*.
- **Stage keys:** Space play/pause · ←/→ or PageUp/PageDown (Bluetooth page-turner pedals) previous/next line ·
  ↑/↓ tempo · −/+ transpose · R restart · F fullscreen · Esc stop.
- In a sheet, `{bars: 4}` before a line sets its length; `{define: F9 base-fret 1 frets 1 x 3 2 1 3}` sets a custom shape.
- **iPad:** Settings → *Share on home Wi-Fi* → scan the QR code → Safari → Share → Add to Home Screen.

## Develop
```bash
npm install
npm run dev          # app with hot reload
npm test             # unit tests (parser, timing, voicings, takes)
npm run typecheck
npm run smoke        # builds, then drives the real app end to end (temporary songs folder)
npm run icons        # re-render build/icon.svg to .png/.icns/.ico and the iPad icons
npm run install-app  # rebuild + reinstall /Applications/AMZ Songbook.app (+ Desktop icon) and a .dmg in dist/
```
Electron + electron-vite + React + TypeScript. `src/shared` holds the pure logic (ChordPro, paste import,
chords, voicings, timing, takes), `src/main` the files, window and Wi-Fi sharing, `src/renderer` the interface.

No song lyrics ship with the app: the demo song "River Lights" is original, and test sheets use made-up lyrics.
