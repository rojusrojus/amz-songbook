// Drums as a groove grid: one bar of steps per lane (hi-hat, snare, kick…), for the whole song and, where a part of the
// song plays differently, for that part (by section name). Kept in songs/<slug>.parts.json with the other instruments.

export type Lane = 'crash' | 'ride' | 'hh' | 'oh' | 'sn' | 'tom' | 'kick';
export const LANES: { id: Lane; label: string; short: string }[] = [
  { id: 'crash', label: 'Crash', short: 'CR' }, { id: 'ride', label: 'Ride', short: 'RD' }, { id: 'hh', label: 'Hi-hat', short: 'HH' },
  { id: 'oh', label: 'Open hi-hat', short: 'OH' }, { id: 'sn', label: 'Snare', short: 'SN' }, { id: 'tom', label: 'Tom', short: 'TM' },
  { id: 'kick', label: 'Kick', short: 'BD' },
];
/** Lanes always shown, even when empty. */
export const MAIN_LANES: Lane[] = ['hh', 'sn', 'kick'];

/** Steps per beat: 2 eighths, 3 triplets (or 6/8), 4 sixteenths. */
export type Sub = 2 | 3 | 4;
export interface Groove {
  sub: Sub;
  /** Per lane, one bar: 'x' a hit, '-' none. */
  hits: Partial<Record<Lane, string>>;
  name?: string;
}

export const stepsOf = (g: Groove, bpb: number) => bpb * g.sub;
export const defaultSub = (bpb: number, ts?: string): Sub => (ts === '6/8' ? 3 : 2);

/** The lane's hits fitted to the bar: cut or padded with rests. */
export function laneSteps(g: Groove, lane: Lane, bpb: number): boolean[] {
  const s = g.hits[lane] ?? ''; const n = stepsOf(g, bpb);
  return Array.from({ length: n }, (_, i) => s[i] === 'x');
}

export function toggleHit(g: Groove, lane: Lane, step: number, bpb: number): Groove {
  const cur = laneSteps(g, lane, bpb); cur[step] = !cur[step];
  const hits = { ...g.hits };
  if (cur.some(Boolean)) hits[lane] = cur.map(b => (b ? 'x' : '-')).join(''); else delete hits[lane];
  const { name: _n, ...rest } = g; // edited: no longer the preset it came from
  return { ...rest, hits };
}

/** A different step size, keeping hits that land on the same spot in the beat. */
export function setSub(g: Groove, sub: Sub, bpb: number): Groove {
  const hits: Groove['hits'] = {};
  for (const l of LANES) {
    const old = laneSteps(g, l.id, bpb); if (!old.some(Boolean)) continue;
    const next = Array.from({ length: bpb * sub }, () => false);
    old.forEach((on, i) => { if (!on) return; const pos = i / g.sub; const j = Math.round(pos * sub); if (Math.abs(j / sub - pos) < 1e-6 && j < next.length) next[j] = true; });
    if (next.some(Boolean)) hits[l.id] = next.map(b => (b ? 'x' : '-')).join('');
  }
  return { sub, hits };
}

/** Count labels for the steps: 1 & 2 &, 1 e & a, 1 trip let. */
export function stepLabels(sub: Sub, bpb: number): string[] {
  const parts = sub === 2 ? ['', '&'] : sub === 3 ? ['', 't', 'l'] : ['', 'e', '&', 'a'];
  const out: string[] = [];
  for (let b = 0; b < bpb; b++) for (let k = 0; k < sub; k++) out.push(k ? parts[k] : String(b + 1));
  return out;
}

/** The step playing at `beatInBar`. */
export const stepAt = (g: Groove, beatInBar: number, bpb: number) => Math.max(0, Math.min(stepsOf(g, bpb) - 1, Math.floor(beatInBar * g.sub + 1e-6)));

/** The lanes that hit at tick `k` (of `ticks` per beat) of the beat at `beatInBar`: [] between steps. */
export function hitsAtTick(g: Groove, bpb: number, beatInBar: number, k: number, ticks = 12): Lane[] {
  const per = ticks / g.sub; if (k % per) return [];
  const step = Math.round(beatInBar) * g.sub + k / per;
  return LANES.filter(l => laneSteps(g, l.id, bpb)[step]).map(l => l.id);
}

// ---------------------------------------------------------------- presets

const lane = (n: number, on: (i: number) => boolean) => Array.from({ length: n }, (_, i) => (on(i) ? 'x' : '-')).join('');

export const PRESETS: { id: string; label: string; make: (bpb: number, ts?: string) => Groove }[] = [
  { id: 'rock', label: 'Rock', make: (bpb, ts) => {
    if (ts === '6/8') return { name: 'rock', sub: 3, hits: { hh: lane(6, () => true), sn: lane(6, i => i === 3), kick: lane(6, i => i === 0) } };
    const n = bpb * 2; return { name: 'rock', sub: 2, hits: { hh: lane(n, () => true), sn: lane(n, i => i % 4 === 2), kick: lane(n, i => i % 4 === 0) } };
  } },
  { id: 'half', label: 'Half-time', make: (bpb, ts) => {
    if (ts === '6/8') return { name: 'half', sub: 3, hits: { hh: lane(6, i => i % 3 === 0), sn: lane(6, i => i === 3), kick: lane(6, i => i === 0) } };
    const n = bpb * 2; return { name: 'half', sub: 2, hits: { hh: lane(n, () => true), sn: lane(n, i => i === Math.floor(bpb / 2) * 2 && bpb > 2), kick: lane(n, i => i === 0 || i === 5 && n > 6) } };
  } },
  { id: 'floor', label: 'Four on the floor', make: bpb => {
    const n = bpb * 2; return { name: 'floor', sub: 2, hits: { oh: lane(n, i => i % 2 === 1), sn: lane(n, i => i % 4 === 2), kick: lane(n, i => i % 2 === 0) } };
  } },
  { id: 'shuffle', label: 'Shuffle', make: bpb => {
    const n = bpb * 3; return { name: 'shuffle', sub: 3, hits: { hh: lane(n, i => i % 3 !== 1), sn: lane(n, i => i % 6 === 3), kick: lane(n, i => i % 6 === 0) } };
  } },
  { id: 'ballad', label: 'Ballad', make: bpb => {
    const n = bpb * 2; return { name: 'ballad', sub: 2, hits: { ride: lane(n, i => i % 2 === 0), sn: lane(n, i => i === n - 2 && bpb >= 3), kick: lane(n, i => i === 0 || (i === 3 && n > 4)) } };
  } },
  { id: 'empty', label: 'Empty', make: (bpb, ts) => ({ sub: defaultSub(bpb, ts), hits: {} }) },
];

/** Fills: one bar, played on the last bar of a part. Each keeps time in the first half and fills the second. */
export const FILLS: { id: string; label: string; make: (bpb: number, ts?: string) => Groove }[] = [
  { id: 'snare-run', label: 'Snare run', make: bpb => {
    const n = bpb * 2; const half = Math.floor(bpb / 2) * 2;
    return { name: 'snare-run', sub: 2, hits: { hh: lane(n, i => i < half), sn: lane(n, i => i >= half || (i % 4 === 2 && i < half)), kick: lane(n, i => i === 0) } };
  } },
  { id: 'toms', label: 'Snare to toms', make: bpb => {
    const n = bpb * 4; const half = Math.floor(bpb / 2) * 4; const q = (n - half) / 2;
    return { name: 'toms', sub: 4, hits: { hh: lane(n, i => i < half && i % 2 === 0), sn: lane(n, i => (i >= half && i < half + q) || (i === 4 && half > 4)), tom: lane(n, i => i >= half + q), kick: lane(n, i => i === 0) } };
  } },
  { id: 'quarters', label: 'Snare on every beat', make: bpb => {
    const n = bpb * 2; return { name: 'quarters', sub: 2, hits: { sn: lane(n, i => i % 2 === 0), kick: lane(n, i => i === 0) } };
  } },
  { id: 'triplet', label: 'Triplet run', make: bpb => {
    const n = bpb * 3; const half = Math.floor(bpb / 2) * 3;
    return { name: 'triplet', sub: 3, hits: { hh: lane(n, i => i < half && i % 3 === 0), sn: lane(n, i => i >= half && i < n - 3), tom: lane(n, i => i >= n - 3), kick: lane(n, i => i === 0) } };
  } },
  { id: 'stop', label: 'Hit on 1, then rest', make: (bpb, ts) => ({ name: 'stop', sub: defaultSub(bpb, ts), hits: { crash: 'x', kick: 'x' } }) },
];

export const presetLabel = (g: Groove) => [...PRESETS, ...FILLS].find(p => p.id === g.name)?.label;

/** The final hit after the last bar: crash and kick together. */
export const FINAL_HIT: Groove = { sub: 2, hits: { crash: 'x', kick: 'x' } };
export const SILENT: Groove = { sub: 2, hits: {} };

/** A groove with a crash added on the 1. */
export function withCrash(g: Groove, bpb: number): Groove {
  const c = laneSteps(g, 'crash', bpb); if (c[0]) return g;
  c[0] = true;
  return { ...g, hits: { ...g.hits, crash: c.map(b => (b ? 'x' : '-')).join('') } };
}

/** Read a groove; anything unexpected is dropped. */
export function parseGroove(v: unknown): Groove | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as { sub?: unknown; hits?: unknown; name?: unknown };
  const sub = ([2, 3, 4] as const).find(s => s === Number(o.sub)) ?? 2;
  const hits: Groove['hits'] = {};
  for (const l of LANES) {
    const s = (o.hits as Record<string, unknown> | undefined)?.[l.id];
    if (typeof s !== 'string') continue;
    const clean = s.slice(0, 64).replace(/[^x-]/gi, '-').toLowerCase();
    if (clean.includes('x')) hits[l.id] = clean;
  }
  return { sub, hits, ...(typeof o.name === 'string' && [...PRESETS, ...FILLS].some(p => p.id === o.name) ? { name: o.name } : {}) };
}
