// The account (Supabase) as sync sees it: this user's rows (row-level security limits every table to them).
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Data, Kind, Remote, Rows } from './sync';

/** Sync's view of the account: rows of this user's tables. */
export class SupabaseRemote implements Remote {
  constructor(private db: SupabaseClient) {}
  private keyCol(kind: Kind) { return kind === 'songs' || kind === 'takes' ? 'slug' : null; }

  async pull<K extends Kind>(kind: K, since: string | null): Promise<Rows[K][]> {
    let q = this.db.from(kind).select('*').order('updated_at').limit(5000);
    if (since) q = q.gt('updated_at', since);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []).map(({ user_id: _u, ...r }) => r) as Rows[K][];
  }
  async insert<K extends Kind>(kind: K, d: Data<K>): Promise<Rows[K] | null> {
    const { data, error } = await this.db.from(kind).insert(d as Record<string, unknown>).select().single();
    if (error) { if (error.code === '23505') return null; throw new Error(error.message); }
    const { user_id: _u, ...r } = data; return r as Rows[K];
  }
  async update<K extends Kind>(kind: K, k: string, base: string, d: Data<K>): Promise<Rows[K] | null> {
    let q = this.db.from(kind).update(d as Record<string, unknown>).eq('updated_at', base);
    const col = this.keyCol(kind); if (col) q = q.eq(col, k);
    const { data, error } = await q.select();
    if (error) throw new Error(error.message);
    if (!data?.length) return null;
    const { user_id: _u, ...r } = data[0]; return r as Rows[K];
  }
  async get<K extends Kind>(kind: K, k: string): Promise<Rows[K] | null> {
    let q = this.db.from(kind).select('*');
    const col = this.keyCol(kind); if (col) q = q.eq(col, k);
    const { data, error } = await q.maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const { user_id: _u, ...r } = data; return r as Rows[K];
  }
}
