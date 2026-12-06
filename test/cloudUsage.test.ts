import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toRow, UsageUploader } from '../src/main/cloudUsage';

const db = (fail = false) => {
  const sent: unknown[][] = [];
  return { sent, client: { from: () => ({ insert: async (rows: unknown[]) => { if (fail) return { error: { message: 'offline' } }; sent.push(rows); return { error: null }; } }) } as never };
};

describe('Mac usage log to the account', () => {
  it('keeps no song names or slugs', () => {
    expect(toRow({ t: '2026-12-06T10:00:00Z', kind: 'click', what: 'Playlists for Fast Car', view: 'library', song: 'fast-car', ms: 12.6 }))
      .toEqual({ device: 'mac', kind: 'click', what: 'Playlists', view: 'library', ms: 13, at: '2026-12-06T10:00:00.000Z' });
    expect(toRow({ t: '2026-12-06T10:00:00Z', kind: 'click', what: 'Move Fast Car up' })?.what).toBe('Move up');
    expect(toRow({ t: 'nope', kind: 'click', what: 'x' })).toBeNull();
    expect(toRow({ t: '2026-12-06T10:00:00Z', kind: 'weird' as never, what: 'x' })).toBeNull();
  });

  it('waits while offline, sends in order later, and sends the old log once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'amz-usage-'));
    const log = join(dir, 'usage-log.jsonl');
    writeFileSync(log, [{ t: '2026-12-01T10:00:00Z', kind: 'session', what: 'app opened' }, { t: '2026-12-01T10:00:01Z', kind: 'click', what: 'Play' }].map(e => JSON.stringify(e)).join('\n') + '\nbroken line\n');
    const q = new UsageUploader(dir);
    q.add([{ t: '2026-12-06T10:00:00Z', kind: 'key', what: 'Space' }]);
    q.backfill([log, join(dir, 'missing.jsonl')]);
    expect(q.waiting).toBe(3);
    await q.flush(db(true).client); // offline
    expect(new UsageUploader(dir).waiting).toBe(3); // kept on disk
    const ok = db();
    await q.flush(ok.client);
    expect(q.waiting).toBe(0);
    expect((ok.sent[0] as { what: string }[]).map(r => r.what)).toEqual(['app opened', 'Play', 'Space']);
  });
});
