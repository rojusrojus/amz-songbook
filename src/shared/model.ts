export const STATUSES = ['loaded', 'learning', 'ready', 'recorded', 'edited', 'uploaded'] as const;
export type Status = (typeof STATUSES)[number];
export const LANGUAGES = ['English', 'Lithuanian', 'Russian'] as const;
/** Language is hidden from the interface for now (filter, sort, editor); songs keep their language underneath. */
export const SHOW_LANGUAGE = false;
export type Language = (typeof LANGUAGES)[number];
export const TIME_SIGNATURES = ['4/4', '3/4', '6/8'] as const;
export type TimeSignature = (typeof TIME_SIGNATURES)[number];
export const SPOTS = ['fireplace room', 'balcony', 'Stanley Park', 'garage'] as const;
export const STANDARD_TUNING = 'E A D G B E';

export interface SongMeta {
  slug: string;
  title: string;
  artist: string;
  key: string;
  tuning: string; // low to high, e.g. "D A D F# B E"
  capo: number;
  transpose: number; // semitones applied to the sheet's chords for display
  simplify: boolean; // show simplified chords (Fm9 → Fm)
  chordsAreShapes: boolean; // chord names are shapes for the tuning (true) or concert pitch (false)
  bpm: number;
  timeSignature: TimeSignature;
  status: Status;
  language: Language;
  spot: string;
  notes: string;
  barOverrides: Record<string, number>; // line id → sung bars
  restOverrides?: Record<string, number>; // line id → rest bars after the line (vocal pause)
  createdAt: string;
  updatedAt: string;
}

export interface Segment { chord?: string; text: string }
export type Line =
  | { kind: 'lyric'; id: string; segments: Segment[]; bars?: number; rest?: number }
  | { kind: 'tab'; id: string; rows: string[]; bars?: number }
  | { kind: 'comment'; id: string; text: string };
export interface Section { name: string; type: string; lines: Line[] }

export interface ChordShape {
  frets: number[]; // low → high string; -1 muted, 0 open, n = fret (absolute)
  baseFret: number; // first fret shown in the diagram
}

export interface SheetMeta {
  title?: string; artist?: string; key?: string; capo?: number; tuning?: string; bpm?: number; timeSignature?: TimeSignature;
}
export interface Sheet { meta: SheetMeta; sections: Section[]; defines: Record<string, ChordShape> }

export type Rating = 'keeper' | 'ok' | 'flubbed' | '';
export interface Take {
  take: number;
  start: string; // local wall-clock ISO with offset, e.g. 2026-12-01T19:31:05-07:00
  durationSec: number;
  spot: string;
  rating: Rating;
  note: string;
}

/** A picture for a song's card: album artwork or an artist / song photo found online. */
export interface ArtCandidate { source: 'album' | 'artist' | 'song'; url: string; credit: string }
/** What was chosen for a song (stored in <data>/art/<slug>.json); none = no picture, don't look again. */
export type ArtChoice = (ArtCandidate & { type?: string; index?: number; of?: number; none?: undefined }) | { none: true; source?: undefined; url?: undefined; credit?: undefined; type?: undefined; index?: undefined; of?: undefined };

/** A set of songs in a chosen order (a setlist, a session, a collection). */
export interface Playlist { id: string; name: string; slugs: string[] }

export interface SongSummary { meta: SongMeta; takes: number; best: Take | null; hasSheet: boolean }

export interface ChecklistItem { id: string; text: string; done: boolean }
export interface Settings {
  dataDir: string;
  theme: 'dark' | 'light';
  fontSize: number; // px for the current line
  /** A song's own text size (same scale as fontSize), by slug; songs without one use fontSize. */
  songSizes?: Record<string, number>;
  stageMode: 'scroll' | 'page';
  pageLines: 2 | 4;
  showChords: boolean;
  showDiagrams: boolean;
  /** The stage's strip of every chord in the song, at the top while playing (on unless turned off). */
  allChords?: boolean;
  countIn: boolean;
  click: boolean; // metronome on/off
  clickVolume: number; // 0..1
  flash: boolean; // the stage frame flashes with the beat
  fill: boolean; // karaoke fill across the active line (separate from auto-scroll)
  lyricsLead: number; // ms the lyrics, highlight and chord diagrams run ahead of the beat (the click stays on the beat)
  autoTake: boolean;
  /** Listen while the stage is open and warn when the guitar sounds out of tune. */
  liveTune?: boolean;
  /** Which instrument this device shows on the stage (each device keeps its own). */
  instrument?: 'main' | 'guitar2' | 'bass' | 'keys' | 'drums';
  /** What the metronome plays: a click, or the song's drum groove when it has one. */
  clickSound?: 'click' | 'groove';
  /** Mark chords played as a barre next to their names (on unless turned off). */
  barreMarks?: boolean;
  /** My own chord shapes for all songs: tuning → chord name → shape key ("355433"). */
  shapePrefs?: Record<string, Record<string, string>>;
  /** Shapes I added myself (Chord wheel → Add to my shapes): tuning → chord name → shape keys. Offered with the usual ones. */
  myShapes?: Record<string, Record<string, string[]>>;
  /** The tuner strip at the top of the stage is hidden (it is shown, and listening, by default). */
  tunerOff?: boolean;
  /** Keep a local usage log (usage-log.jsonl in the data folder) so the app can be improved from how it is used. */
  usageLog?: boolean;
  /** Look up card pictures online (album artwork, artist photos) from the title and artist. */
  artwork?: boolean;
  /** Show the pictures behind the library cards. */
  showArt?: boolean;
  /** How strongly the card pictures show (alpha, 0.05–0.7). */
  artOpacity?: number;
  linkImport: boolean;
  share: boolean;
  sharePort: number;
  checklist: ChecklistItem[];
  checklistSession: string;
}

export const DEFAULT_CHECKLIST = [
  'Gain set on the Scarlett',
  'Phone on airplane mode',
  'DJI mics charged',
  'Camera recording',
  'Overhead lights noted (garage)',
  'Guitar tuned to the song’s tuning',
];

export function slugify(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'song';
}

export function newMeta(p: Partial<SongMeta> & { title: string }): SongMeta {
  const now = new Date().toISOString();
  return {
    slug: p.slug ?? slugify(`${p.title} ${p.artist ?? ''}`), title: p.title, artist: p.artist ?? '', key: p.key ?? '',
    tuning: p.tuning ?? STANDARD_TUNING, capo: p.capo ?? 0, transpose: p.transpose ?? 0, simplify: p.simplify ?? false,
    chordsAreShapes: p.chordsAreShapes ?? true, bpm: p.bpm ?? 80, timeSignature: p.timeSignature ?? '4/4',
    status: p.status ?? 'loaded', language: p.language ?? 'English', spot: p.spot ?? '', notes: p.notes ?? '',
    barOverrides: p.barOverrides ?? {}, createdAt: p.createdAt ?? now, updatedAt: now,
  };
}

/** Settings before any are changed (dataDir: where the Mac keeps the songs; unused on the web). */
export function baseSettings(dataDir: string): Settings {
  return {
    dataDir, theme: 'dark', fontSize: 64, stageMode: 'scroll', pageLines: 2, showChords: true, showDiagrams: true,
    countIn: true, click: true, clickVolume: 0.6, flash: true, fill: true, lyricsLead: 200, autoTake: false, liveTune: false, usageLog: true, artwork: true, linkImport: false, share: false, sharePort: 4747,
    checklist: DEFAULT_CHECKLIST.map((text, i) => ({ id: `c${i}`, text, done: false })), checklistSession: '',
  };
}
