// The take log: one CSV per song (takes/<slug>.csv), easy to open in a spreadsheet.
import type { Rating, Take } from './model';

export const TAKE_COLUMNS = ['take', 'start', 'duration', 'spot', 'rating', 'note'] as const;

/** Local wall-clock time with its UTC offset, e.g. 2026-12-01T19:31:05-07:00 (matches camera/DAW file times). */
export function localStamp(d = new Date()): string {
  const p = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
    + `${off >= 0 ? '+' : '-'}${p(Math.trunc(off / 60))}:${p(off % 60)}`;
}

export const formatDuration = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
export function parseDuration(v: string): number {
  const m = /^(\d+):(\d{1,2})$/.exec(v.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number(v) || 0;
}

const RATINGS: Record<string, Rating> = { keeper: 'keeper', '★': 'keeper', ok: 'ok', flubbed: 'flubbed' };

function cell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function takesToCsv(takes: Take[]): string {
  const rows = takes.map(t => [t.take, t.start, formatDuration(t.durationSec), t.spot, t.rating, t.note].map(cell).join(','));
  return [TAKE_COLUMNS.join(','), ...rows].join('\n') + '\n';
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; continue; }
    if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(v => v !== ''));
}

export function csvToTakes(text: string): Take[] {
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  const ix = (k: string) => head.indexOf(k);
  return rows.map(r => ({
    take: Number(r[ix('take')]) || 0, start: r[ix('start')] ?? '', durationSec: parseDuration(r[ix('duration')] ?? '0'),
    spot: r[ix('spot')] ?? '', rating: RATINGS[(r[ix('rating')] ?? '').toLowerCase()] ?? '', note: r[ix('note')] ?? '',
  }));
}

/** Best take: latest keeper, else latest OK. */
export function bestTake(takes: Take[]): Take | null {
  const by = (r: Rating) => [...takes].reverse().find(t => t.rating === r) ?? null;
  return by('keeper') ?? by('ok');
}
