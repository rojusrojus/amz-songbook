// One-time move of old songs (one line = 1 bar per chord + per-line bar/rest overrides) to bar notation.
// A backup of songs/ is made first; a song is rewritten only if its timing comes out identical.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isBarFormat, legacyToBars, parseBarSheet, serializeBarSheet, withTabsPlayed } from '../shared/bars';
import { parseChordPro } from '../shared/chordpro';
import type { SongMeta } from '../shared/model';
import { buildBarTimeline } from '../shared/playback';
import { buildTimeline } from '../shared/timing';
import { writeAtomic } from './storage';

export interface MigrationReport { converted: string[]; failed: string[]; backup: string | null }

export function migrateSongs(dataDir: string, today = new Date().toLocaleDateString('en-CA')): MigrationReport {
  const dir = join(dataDir, 'songs');
  const report: MigrationReport = { converted: [], failed: [], backup: null };
  if (!existsSync(dir)) return report;
  const todo = readdirSync(dir).filter(f => f.endsWith('.json') && !f.endsWith('.parts.json')).filter(f => {
    const cho = join(dir, f.replace(/\.json$/, '.cho'));
    return existsSync(cho) && readFileSync(cho, 'utf8').trim() && !isBarFormat(readFileSync(cho, 'utf8'));
  });
  if (!todo.length) return report;

  const backup = join(dataDir, `songs-backup-${today}`);
  if (!existsSync(backup)) cpSync(dir, backup, { recursive: true });
  report.backup = backup;

  for (const f of todo) {
    const slug = f.replace(/\.json$/, '');
    try {
      const meta = JSON.parse(readFileSync(join(dir, f), 'utf8')) as SongMeta & { restOverrides?: Record<string, number> };
      const m = { timeSignature: meta.timeSignature ?? '4/4', barOverrides: meta.barOverrides ?? {}, restOverrides: meta.restOverrides ?? {} };
      const old = parseChordPro(readFileSync(join(dir, `${slug}.cho`), 'utf8'));
      const lt = buildTimeline(old.sections, m);
      const oldStarts = lt.map(t => t.startBeat);
      const oldTotal = lt.length ? lt[lt.length - 1].startBeat + lt[lt.length - 1].beats : 0;
      const text = serializeBarSheet(legacyToBars(old, m), m.timeSignature);
      // Tabs played as before, for the check (the song itself then skips tabs without chords).
      const tl = buildBarTimeline(withTabsPlayed(parseBarSheet(text, m.timeSignature)), m.timeSignature);
      const same = JSON.stringify(oldStarts) === JSON.stringify(tl.groups.map(g => g.start)) && oldTotal === tl.total;
      if (!same) { report.failed.push(slug); continue; }
      writeAtomic(join(dir, `${slug}.cho`), text);
      const { restOverrides: _r, ...rest } = meta;
      writeAtomic(join(dir, f), JSON.stringify({ ...rest, barOverrides: {}, updatedAt: new Date().toISOString() }, null, 2) + '\n');
      report.converted.push(slug);
    } catch {
      report.failed.push(slug);
    }
  }
  writeFileSync(join(dataDir, 'migration-log.txt'),
    `${new Date().toISOString()} bar notation\nbackup: ${backup}\nconverted (${report.converted.length}): ${report.converted.join(', ')}\nleft as they were (${report.failed.length}): ${report.failed.join(', ') || '-'}\n`, { flag: 'a' });
  return report;
}
