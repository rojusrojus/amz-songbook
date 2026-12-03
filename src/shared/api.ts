import type { Settings, SongMeta, SongSummary, Take } from './model';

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
  searchChords(query: string, want?: { title: string; artist: string }): Promise<{ title: string; artist: string; type: string; version: number; rating: number; votes: number; url: string }[]>;
  // Desktop only:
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
  'searchChords', 'fetchLink', // so the iPad can find and import chords too (public sites only, see linkImport.ts)
];
