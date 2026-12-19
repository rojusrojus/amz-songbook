import type { Cover, NewCover } from './covers';
import type { PlayState } from './sync';
import type { SongParts } from './parts';
import type { DemoCopyResult } from './demoCopy';
import type { ArtCandidate, ArtChoice, Playlist, Settings, SongMeta, SongSummary, Take } from './model';

export interface UsageEvent { t: string; kind: 'click' | 'change' | 'key' | 'view' | 'error' | 'session'; what: string; view?: string; song?: string; ms?: number }
/** The Mac app and the account (Settings → Account). */
export interface MacCloudStatus { configured: boolean; email: string | null; linked: boolean; state: 'idle' | 'syncing' | 'offline' | 'error'; last: number | null; pending: number; error?: string; /** The account ended this Mac's sign-in: sign in again. */ signedOut?: boolean }
/** Before linking the Mac: how its songs compare with the account's (counts only). */
export interface CloudLinkPreview { same: number; differ: number; onlyMac: number; onlyAccount: number }
export interface ShareInfo { on: boolean; urls: string[]; qr: string | null; error?: string }

/** Everything the interface asks of the app. In Electron it goes over IPC; on the iPad over HTTP. */
export interface Api {
  listSongs(): Promise<SongSummary[]>;
  getSong(slug: string): Promise<{ meta: SongMeta; cho: string; parts: SongParts }>;
  /** Other instruments (songs/<slug>.parts.json); the main sheet is not touched. */
  saveParts(slug: string, parts: SongParts): Promise<void>;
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
  exportTakes(): Promise<string | null>;
  chooseDataDir(): Promise<Settings>;
  showDataFolder(): Promise<void>;
  setPlaying(playing: boolean): Promise<void>;
  toggleFullscreen(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  copyText(text: string): Promise<void>;
  /** The account, from the Mac (desktop only; not over Wi-Fi): sign in, see what linking does, link, sync, sign out. */
  cloudStatus(): Promise<MacCloudStatus>;
  cloudSignIn(email: string, password: string): Promise<CloudLinkPreview>;
  cloudPreview(): Promise<CloudLinkPreview>;
  cloudLink(): Promise<string>;
  cloudSyncNow(): Promise<MacCloudStatus>;
  cloudSignOut(): Promise<void>;
  /** "Get the demo songs" into the signed-in account (the owner's Google account only). */
  cloudCopyDemo(): Promise<DemoCopyResult>;
  /** AMZ covers (links to the owner's YouTube covers, the same for every account); adding and removing: the owner only. */
  listCovers(): Promise<Cover[]>;
  coversAdmin(): Promise<boolean>;
  addCover(c: NewCover): Promise<Cover>;
  removeCover(id: string): Promise<void>;
}

export const REMOTE_METHODS: (keyof Api)[] = [
  'listSongs', 'getSong', 'saveSong', 'saveParts', 'deleteSong', 'listTakes', 'saveTakes', 'allTakesCsv', 'getSettings', 'saveSettings', 'shareInfo',
  'searchChords', 'fetchLink', 'logEvents', 'now', 'publishPlay', 'getPlay', 'listPlaylists', 'savePlaylists', 'findArtwork', 'chooseArtwork', 'getArtwork', 'listCovers', // so the iPad can find and import chords too (public sites only, see linkImport.ts)
];
