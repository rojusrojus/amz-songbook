import { hasParts, parseParts, serializeParts, type SongParts } from '../shared/parts';
// Plain-file storage: <dataDir>/songs/<slug>.cho + <slug>.json, <dataDir>/takes/<slug>.csv.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CHECKLIST, newMeta, type Playlist, type Settings, type SongMeta, type SongSummary, type Take } from '../shared/model';
import { bestTake, csvToTakes, takesToCsv } from '../shared/takes';

export const defaultDataDir = () => process.env.AMZ_DATA_DIR || join(homedir(), 'AMZ-Songbook');

export function defaultSettings(): Settings {
  return {
    dataDir: defaultDataDir(), theme: 'dark', fontSize: 64, stageMode: 'scroll', pageLines: 2, showChords: true, showDiagrams: true,
    countIn: true, click: true, clickVolume: 0.6, flash: true, fill: true, lyricsLead: 200, autoTake: false, liveTune: false, usageLog: true, artwork: true, linkImport: false, share: false, sharePort: 4747,
    checklist: DEFAULT_CHECKLIST.map((text, i) => ({ id: `c${i}`, text, done: false })), checklistSession: '',
  };
}

export function writeAtomic(path: string, text: string) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  renameSync(tmp, path);
}

const SAFE_SLUG = /^[a-z0-9а-яё][a-z0-9а-яё-]{0,79}$/i;
function checkSlug(slug: string) { if (!SAFE_SLUG.test(slug)) throw new Error(`Bad song id: ${slug}`); return slug; }

export class Store {
  constructor(public dir: string) {}
  get songsDir() { return join(this.dir, 'songs'); }
  get takesDir() { return join(this.dir, 'takes'); }
  ensure() { mkdirSync(this.songsDir, { recursive: true }); mkdirSync(this.takesDir, { recursive: true }); }

  listSongs(): SongSummary[] {
    this.ensure();
    return readdirSync(this.songsDir).filter(f => f.endsWith('.json') && !f.endsWith('.parts.json')).map(f => {
      const meta = this.readMeta(f.slice(0, -5));
      const takes = this.listTakes(meta.slug);
      const cho = join(this.songsDir, `${meta.slug}.cho`);
      const hasSheet = existsSync(cho) && /\S/.test(readFileSync(cho, 'utf8').replace(/^\s*\{[^}]*\}\s*$/gm, ''));
      return { meta, takes: takes.length, best: bestTake(takes), hasSheet };
    }).sort((a, b) => a.meta.title.localeCompare(b.meta.title));
  }

  readMeta(slug: string): SongMeta {
    const raw = JSON.parse(readFileSync(join(this.songsDir, `${checkSlug(slug)}.json`), 'utf8'));
    return { ...newMeta({ title: raw.title ?? slug }), ...raw, slug };
  }

  getSong(slug: string) {
    const meta = this.readMeta(slug);
    const p = join(this.songsDir, `${slug}.cho`);
    const pp = join(this.songsDir, `${slug}.parts.json`);
    return { meta, cho: existsSync(p) ? readFileSync(p, 'utf8') : '', parts: parseParts(existsSync(pp) ? readFileSync(pp, 'utf8') : null) };
  }

  uniqueSlug(base: string) {
    let s = checkSlug(base); let n = 2;
    while (existsSync(join(this.songsDir, `${s}.json`))) s = `${base}-${n++}`;
    return s;
  }

  saveSong(meta: SongMeta, cho: string | null, isNew = false): SongMeta {
    this.ensure();
    const slug = isNew ? this.uniqueSlug(meta.slug) : checkSlug(meta.slug);
    const saved = { ...meta, slug, updatedAt: new Date().toISOString() };
    writeAtomic(join(this.songsDir, `${slug}.json`), JSON.stringify(saved, null, 2) + '\n');
    if (cho !== null) writeAtomic(join(this.songsDir, `${slug}.cho`), cho);
    return saved;
  }

  /** Other instruments' parts: songs/<slug>.parts.json (removed when there are none). */
  saveParts(slug: string, parts: SongParts) {
    const p = join(this.songsDir, `${checkSlug(slug)}.parts.json`);
    if (!existsSync(join(this.songsDir, `${checkSlug(slug)}.json`))) throw new Error('No such song');
    if (hasParts(parseParts(JSON.stringify(parts)))) writeAtomic(p, serializeParts(parts)); else rmSync(p, { force: true });
  }

  /** Playlists live in one file next to the songs: <data>/playlists.json. */
  listPlaylists(): Playlist[] {
    const p = join(this.dir, 'playlists.json');
    try { const v = JSON.parse(readFileSync(p, 'utf8')); return Array.isArray(v) ? v.filter(x => x && typeof x.id === 'string' && Array.isArray(x.slugs)) : []; } catch { return []; }
  }
  savePlaylists(list: Playlist[]): Playlist[] {
    const clean = list.map(p => ({ id: String(p.id).slice(0, 40), name: String(p.name).trim().slice(0, 80) || 'Playlist', slugs: [...new Set(p.slugs.map(String))].filter(s => /^[\p{L}\p{N}-]+$/u.test(s)) }));
    mkdirSync(this.dir, { recursive: true });
    writeAtomic(join(this.dir, 'playlists.json'), JSON.stringify(clean, null, 2) + '\n');
    return clean;
  }

  exists(slug: string) { return existsSync(join(this.songsDir, `${checkSlug(slug)}.json`)); }

  deleteSong(slug: string) {
    for (const ext of ['json', 'cho', 'parts.json']) rmSync(join(this.songsDir, `${checkSlug(slug)}.${ext}`), { force: true });
  }

  listTakes(slug: string): Take[] {
    const p = join(this.takesDir, `${checkSlug(slug)}.csv`);
    return existsSync(p) ? csvToTakes(readFileSync(p, 'utf8')) : [];
  }

  saveTakes(slug: string, takes: Take[]) {
    this.ensure();
    writeAtomic(join(this.takesDir, `${checkSlug(slug)}.csv`), takesToCsv(takes));
  }

  allTakesCsv(): string {
    const rows = ['song,artist,take,start,duration,spot,rating,note'];
    for (const s of this.listSongs()) {
      const csv = takesToCsv(this.listTakes(s.meta.slug)).trim().split('\n').slice(1);
      const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      for (const r of csv) rows.push(`${q(s.meta.title)},${q(s.meta.artist)},${r}`);
    }
    return rows.join('\n') + '\n';
  }
}

export class SettingsFile {
  constructor(private path: string) {}
  read(): Settings {
    try { return { ...defaultSettings(), ...JSON.parse(readFileSync(this.path, 'utf8')) }; } catch { return defaultSettings(); }
  }
  write(patch: Partial<Settings>): Settings {
    const next = { ...this.read(), ...patch };
    writeAtomic(this.path, JSON.stringify(next, null, 2));
    return next;
  }
}
