// Several devices on the same Wi-Fi, one leading: the leader's playback state is shared through the Mac, and every
// follower computes the same song position from the Mac's clock. Also: "something changed" events so every open
// screen refreshes.

/** Where the leader's playback is: beat `anchorBeat` happened at Mac time `anchorMs`, moving at `rate` beats/s. */
export interface PlayState {
  leader: string; // device name
  slug: string; playlist?: string;
  playing: boolean; // false: stopped at `anchorBeat`
  anchorMs: number; anchorBeat: number; rate: number;
  bpm: number; trim: number;
  countTo: number | null; countLead: number; // a count-in leading into beat countTo
  stopAt: number; // where this playback ends
  seq: number; // newer state wins
}

export type SyncEvent =
  | { type: 'changed'; what: 'song' | 'library' | 'playlists' | 'art'; slug?: string }
  | { type: 'play'; state: PlayState }
  /** Progress of listening to words (desktop only): the model download, then the listening. */
  | { type: 'words'; stage: 'download'; loadedMb: number; totalMb: number }
  | { type: 'words'; stage: 'listening'; seconds: number };

/** The leader's song position at Mac time `nowMs`. */
export function beatAt(s: PlayState, nowMs: number): number {
  return s.playing ? s.anchorBeat + ((nowMs - s.anchorMs) / 1000) * s.rate : s.anchorBeat;
}

/**
 * Offset of the Mac's clock from this device's (Mac time ≈ local Date.now() + offset), from round trips:
 * each sample is [sent, macTime, received] in ms. The fastest round trips are the most precise.
 */
export function clockOffset(samples: [number, number, number][]): { offset: number; rtt: number } {
  const best = [...samples].sort((a, b) => (a[2] - a[0]) - (b[2] - b[0])).slice(0, Math.max(1, Math.ceil(samples.length / 3)));
  const offs = best.map(([t0, mac, t1]) => mac - (t0 + t1) / 2).sort((a, b) => a - b);
  return { offset: offs[Math.floor(offs.length / 2)], rtt: best[0][2] - best[0][0] };
}

/** A short, readable name for this device. */
export function deviceName(ua: string, desktop: boolean): string {
  if (desktop) return 'Mac';
  if (/iPad|Macintosh.*Mobile/.test(ua) || (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome/.test(ua))) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android';
  return 'Browser';
}
