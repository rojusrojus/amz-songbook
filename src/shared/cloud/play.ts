// Lead/follow across the internet: the leader's playback state goes over the account's private Realtime channel
// ("play:<user id>", see supabase/migrations). anchorMs on the channel is the account server's clock; each device
// measures its offset to it (server_now), so every follower computes the same song position.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { PlayState } from '../sync';

/** The server's clock now (ms), from one round trip; used for clock samples [sent, server, received]. */
export async function serverNow(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.rpc('server_now');
  if (error) throw new Error(error.message);
  return Date.parse(String(data));
}

export class PlayChannel {
  private ch: RealtimeChannel | null = null;
  last: PlayState | null = null;
  constructor(private db: SupabaseClient, private uid: string, private onState: (s: PlayState) => void) {}

  async open() {
    if (this.ch) return;
    await this.db.realtime.setAuth();
    this.ch = this.db.channel(`play:${this.uid}`, { config: { private: true, broadcast: { self: false } } })
      .on('broadcast', { event: 'play' }, ({ payload }) => {
        const s = payload as PlayState;
        if (!s || typeof s.anchorMs !== 'number' || typeof s.slug !== 'string') return;
        if (this.last && s.leader === this.last.leader && s.seq < this.last.seq) return; // older news
        this.last = s; this.onState(s);
      })
      .subscribe();
  }
  send(s: PlayState) {
    this.last = s;
    void this.ch?.send({ type: 'broadcast', event: 'play', payload: s }).catch(() => undefined);
  }
  async close() { if (this.ch) await this.db.removeChannel(this.ch).catch(() => undefined); this.ch = null; }
}
