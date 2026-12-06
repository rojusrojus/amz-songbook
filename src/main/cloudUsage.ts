// The Mac's usage log, sent to the account too (the `events` table, device "mac"), as the web app does. The local
// file (usage-log.jsonl) stays as it is. Waiting events are kept in userData/usage-pending.json until they are sent
// (signed out or offline: they wait; at most the newest 5000). Song slugs are not sent, and "… for <song>" / "… of
// <song>" endings of control labels are cut, so no song names go up.
import type { SupabaseClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UsageEvent } from '../shared/api';
import { writeAtomic } from './storage';

const KINDS = new Set(['click', 'change', 'key', 'view', 'error', 'session']);
const MAX = 5000;
export interface EventRow { device: 'mac'; kind: string; what: string; view: string | null; ms: number | null; at: string }

/** One event as a row for the account (null if it isn't one). */
export function toRow(e: Partial<UsageEvent>): EventRow | null {
  if (!e || !KINDS.has(String(e.kind)) || typeof e.what !== 'string' || !e.t || Number.isNaN(Date.parse(String(e.t)))) return null;
  const what = e.what.replace(/\s+(for|of)\s.*$/, '').replace(/^Move .* (up|down)$/, 'Move $1').slice(0, 120);
  return { device: 'mac', kind: String(e.kind), what, view: e.view ? String(e.view).slice(0, 40) : null, ms: typeof e.ms === 'number' && Number.isFinite(e.ms) ? Math.round(e.ms) : null, at: new Date(String(e.t)).toISOString() };
}

export class UsageUploader {
  private pending: EventRow[];
  private sending: Promise<void> | null = null;
  constructor(private dir: string) {
    try { this.pending = JSON.parse(readFileSync(this.file, 'utf8')) as EventRow[]; } catch { this.pending = []; }
  }
  private get file() { return join(this.dir, 'usage-pending.json'); }
  private save() { try { writeAtomic(this.file, JSON.stringify(this.pending)); } catch { /* never break the app */ } }

  add(events: Partial<UsageEvent>[]) {
    const rows = events.map(toRow).filter((r): r is EventRow => !!r);
    if (!rows.length) return;
    this.pending = [...this.pending, ...rows].slice(-MAX);
    this.save();
  }
  /** The log kept on this Mac before it was sent anywhere: queued once (oldest first). */
  backfill(files: string[]) {
    const rows: Partial<UsageEvent>[] = [];
    for (const f of files) if (existsSync(f)) for (const l of readFileSync(f, 'utf8').split('\n')) { try { if (l.trim()) rows.push(JSON.parse(l)); } catch { /* skip a broken line */ } }
    rows.sort((a, b) => String(a.t).localeCompare(String(b.t)));
    const before = this.pending; this.pending = []; this.add(rows); this.pending = [...this.pending, ...before].slice(-MAX); this.save();
  }
  get waiting() { return this.pending.length; }
  clear() { this.pending = []; this.save(); }

  /** Send what waits, 500 at a time; on a failure the rest waits for next time. */
  flush(db: SupabaseClient | null): Promise<void> {
    if (!db || !this.pending.length) return Promise.resolve();
    return (this.sending ??= (async () => {
      try {
        while (this.pending.length) {
          const batch = this.pending.slice(0, 500);
          const { error } = await db.from('events').insert(batch);
          if (error) break;
          this.pending = this.pending.slice(batch.length); this.save();
        }
      } catch { /* offline: next time */ } finally { this.sending = null; }
    })());
  }
}
