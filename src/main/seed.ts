// First run: the starting songs (metadata only; you paste your own sheets) and an original demo song for testing.
import { newMeta } from '../shared/model';
import type { Store } from './storage';

// An original song written for this app (lyrics and chords free to use), so every feature can be tried.
export const DEMO_CHO = `{title: River Lights (AMZ demo)}
{artist: AMZ demo}
{key: G}
{tempo: 72}
{time: 4/4}
{define: Cadd9 base-fret 1 frets x 3 2 0 3 3}

{start_of_intro: Intro}
[G] [Cadd9] [Em] [D] x2
{end_of_intro}

{start_of_verse: Verse 1}
[G]Slow water under the [Cadd9]bridge tonight
[Em]carries the porch lamp [D]down the line
[G]I keep a song in my [Cadd9]coat to stay
[Em]warm till the morning [D]finds its way
{end_of_verse}

{start_of_chorus: Chorus}
[C]Oh, river [G]lights, [D]drifting [Em]on
{bars: 4}
[C]hold the tune till the [D]night is gone
[C]Oh, river [G]lights, [D]don't let [Em]go
[C]sing it [D]quiet, sing it [G]slow
{end_of_chorus}

{start_of_part: Riff}
{start_of_tab}
e|-----3-----3-----0-----2---|
B|---3-----3-----0-----3-----|
G|-0-----0-----0-----2-------|
{end_of_tab}
{end_of_part}

{start_of_verse: Verse 2}
[G]Fog on the window, the [Cadd9]kettle sings
[Em]all of the small and the [D]patient things
[G]one more time from the [Cadd9]top, I say
[Em]this is the take that we [D]keep today
{end_of_verse}

{start_of_outro: Outro}
[C] [D] [G]
{end_of_outro}
`;

export function seed(store: Store) {
  store.ensure();
  if (store.listSongs().length) return;
  const songs = [
    newMeta({ title: 'Creep', artist: 'Radiohead', key: 'G', bpm: 92, notes: 'Usual chords G B C Cm, no capo. Alternative: capo 5 acoustic version.', status: 'learning' }),
    newMeta({ title: 'Let Down', artist: 'Radiohead', key: 'A', bpm: 76, status: 'learning' }),
    newMeta({ title: 'How Low', artist: 'José González', tuning: 'D A D F# B E', capo: 1, bpm: 80, status: 'learning' }),
    newMeta({ title: 'Between the Bars', artist: 'Elliott Smith', tuning: 'D G C F A D', bpm: 66, timeSignature: '3/4', notes: 'Original is a whole step down. Chord names are the shapes you play.', status: 'learning' }),
  ];
  for (const m of songs) store.saveSong(m, '', true);
  store.saveSong(newMeta({ title: 'River Lights (AMZ demo)', artist: 'AMZ demo', key: 'G', bpm: 72, status: 'ready', spot: 'fireplace room', notes: 'Original demo song for trying the app.' }), DEMO_CHO, true);
}
