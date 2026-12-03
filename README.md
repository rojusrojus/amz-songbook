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
- Songs are rows of bars, written in bar notation (readable by hand):
  ```
  {time: 4/4}
  {tempo: 72}
  {x_bars: 1}
  {start_of_verse: Verse 1}
  and | [G]Slow water under the | [Cadd9]bridge to~ | night | - |   ← "and" = pickup, "-" = rest, ~ = word carries on
  | [G] | [D] | (2) [Em] | [C@3] | x2                              ← (2) = 2-beat bar, @3 = chord on beat 3, x2 = repeat row
  {end_of_verse}
  ```
  `{repeat: 2}` right after a section start repeats the section. `{define: F9 base-fret 1 frets 1 x 3 2 1 3}` sets a custom shape.
- **Rhythm editor:** in the song editor (Rhythm under each row) or on the stage (✎ Rhythm when stopped): add/remove bars,
  split/join rows, insert an instrumental row, drag chords to a beat, move where a bar's words start, repeats, undo/redo.
- **Learn timing** (stage → More): play along; Space / left pedal at every bar, → / right pedal at every new row, Esc to finish.
  The bars are built from the taps and a BPM is suggested.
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
