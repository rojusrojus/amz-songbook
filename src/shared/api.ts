import type { PlayState } from './sync';
import type { ArtCandidate, ArtChoice, Playlist, Settings, SongMeta, SongSummary, Take, Language } from './model';

export interface UsageEvent { t: string; kind: 'click' | 'change' | 'key' | 'view' | 'error' | 'session'; what: string; view?: string; song?: string; ms?: number }
/** A word heard in a recording (listening, step 3): seconds from the start. */
export interface HeardWord { text: string; start: number; end: number }
export interface WordsStatus { ready: boolean; sizeMb: number; model: string }
export interface ShareInfo { on: boolean; urls: string[]; qr: string | null; error?: string }

/** Everything the interface asks of the app. In Electron it goes over IPC; on the iPad over HTTP. */
export interface Api {
  listSongs(): Promise<SongSummary[]>;
  getSong(slug: string): Promise<{ meta: SongMeta; cho: string }>;
  saveSong(meta: SongMeta, cho: string | null): Promise<SongMeta>; // cho null: metadata only
  deleteSong(slug: string): Promise<void>;
  listTakes(slug: string): Promise<Take[]>;
  saveTakes(slug: string, takes: Take[]): Promise<void>;
  allTakesCsv(): Promise<string>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  shareInfo(): Promise<ShareInfo>;
  fetchLink(url: string): Promise<string>;
  /** Local usage log (controls used, views, errors; never lyrics), appended to usage-log.jsonl in the data folder. */
  logEvents(events: UsageEvent[]): Promise<void>;
  /** Sync between devices: the Mac's clock (ms), the leader's playback state (publish / last known). */
  now(): Promise<number>;
  publishPlay(state: PlayState): Promise<void>;
  getPlay(): Promise<PlayState | null>;
  listPlaylists(): Promise<Playlist[]>;
  savePlaylists(list: Playlist[]): Promise<Playlist[]>;
  /** Card pictures: candidates found online, choose one (downloaded) or none, and the saved one for a card. */
  findArtwork(slug: string): Promise<ArtCandidate[]>;
  chooseArtwork(slug: string, c: ArtCandidate | null, index?: number, of?: number): Promise<ArtChoice>;
  getArtwork(slug: string): Promise<{ url: string; credit: string; index: number; of: number } | { none: true } | null>;
  searchChords(query: string, want?: { title: string; artist: string }): Promise<{ title: string; artist: string; type: string; version: number; rating: number; votes: number; url: string }[]>;
  // Desktop only:
  /** The speech model for listening to words: downloaded yet? Then the words of a recording (16 kHz mono). */
  wordsStatus(): Promise<WordsStatus>;
  transcribeWords(samples: Float32Array, language: Language): Promise<HeardWord[]>;
  exportTakes(): Promise<string | null>;
  chooseDataDir(): Promise<Settings>;
  showDataFolder(): Promise<void>;
  setPlaying(playing: boolean): Promise<void>;
  toggleFullscreen(): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  copyText(text: string): Promise<void>;
}

export const REMOTE_METHODS: (keyof Api)[] = [
  'listSongs', 'getSong', 'saveSong', 'deleteSong', 'listTakes', 'saveTakes', 'allTakesCsv', 'getSettings', 'saveSettings', 'shareInfo',
  'searchChords', 'fetchLink', 'logEvents', 'now', 'publishPlay', 'getPlay', 'listPlaylists', 'savePlaylists', 'findArtwork', 'chooseArtwork', 'getArtwork', // so the iPad can find and import chords too (public sites only, see linkImport.ts)
];
