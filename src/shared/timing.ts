// Tempo and line timing. Everything is counted in beats, so a tempo change mid-song is seamless.
import type { Line, Section, SongMeta, TimeSignature } from './model';

/** 4/4 → 4 beats, 3/4 → 3, 6/8 → 2 (the beat is a dotted quarter; BPM is counted in dotted quarters). */
export function beatsPerBar(ts: TimeSignature): number {
  return ts === '3/4' ? 3 : ts === '6/8' ? 2 : 4;
}

export type PlayLine = Exclude<Line, { kind: 'comment' }>;
export interface TimedLine {
  index: number; // in the flat list of playable lines
  section: number;
  line: PlayLine;
  bars: number; // sung bars (the karaoke fill runs over these)
  rest: number; // bars of vocal pause after the line (the line waits; the click goes on)
  startBeat: number;
  beats: number; // whole line: sung + rest
  singBeats: number;
  /** Beat (from the line start) at which each segment's chord starts; null for text before the first chord. */
  segmentBeats: (number | null)[];
}

export function chordCount(line: Line): number {
  return line.kind === 'lyric' ? line.segments.filter(s => s.chord !== undefined).length : 0;
}

/** Bars for a line: override (song metadata) → {bars:n} in the sheet → 1 bar per chord → 2 bars without chords (4 for tab). */
export function lineBars(line: PlayLine, overrides: Record<string, number>): number {
  const o = overrides[line.id] ?? line.bars;
  if (o && o > 0) return o;
  if (line.kind === 'tab') return 4;
  const chords = chordCount(line);
  // A chord-only line (intro, instrumental) marked "x2" plays that many times.
  if (chords && line.kind === 'lyric' && line.segments.every(s => /^\s*(\(?x\s*\d{1,2}\)?|\d{1,2}\s*x)?\s*$/i.test(s.text))) {
    const rep = /x\s*(\d{1,2})|(\d{1,2})\s*x/i.exec(line.segments.map(s => s.text).join(' '));
    if (rep) return chords * Math.max(1, Number(rep[1] ?? rep[2]));
  }
  return chords || 2;
}

/** Rest bars after a line (a vocal pause): song metadata → {rest:n} in the sheet → none. */
export function lineRest(line: PlayLine, rests: Record<string, number> | undefined): number {
  const r = rests?.[line.id] ?? (line as { rest?: number }).rest;
  return r && r > 0 ? r : 0;
}

export function buildTimeline(sections: Section[], meta: Pick<SongMeta, 'timeSignature' | 'barOverrides'> & { restOverrides?: Record<string, number> }): TimedLine[] {
  const bpb = beatsPerBar(meta.timeSignature);
  const out: TimedLine[] = [];
  let beat = 0;
  sections.forEach((s, si) => s.lines.forEach(l => {
    if (l.kind === 'comment') return;
    const bars = lineBars(l, meta.barOverrides);
    const rest = lineRest(l, meta.restOverrides);
    const singBeats = bars * bpb;
    const beats = (bars + rest) * bpb;
    const n = chordCount(l);
    let k = 0;
    const segmentBeats = l.kind === 'lyric'
      ? l.segments.map(seg => (seg.chord !== undefined ? (singBeats * k++) / n : null))
      : [];
    out.push({ index: out.length, section: si, line: l, bars, rest, startBeat: beat, beats, singBeats, segmentBeats });
    beat += beats;
  }));
  return out;
}

export const secondsPerBeat = (bpm: number, trim = 1) => 60 / (bpm * trim);

/** Chord start times in seconds from the line start: chord k starts on the downbeat of its bar. */
export function chordTimes(t: TimedLine, bpm: number, trim = 1): number[] {
  return t.segmentBeats.filter((b): b is number => b !== null).map(b => b * secondsPerBeat(bpm, trim));
}

/**
 * Karaoke fill position (0..1 of the line width) at `beat` beats into the line, given each segment's
 * left edge as a fraction of the line width. The fill reaches a chord's segment exactly when that chord starts.
 */
export function fillFraction(t: TimedLine, beat: number, segmentX: number[]): number {
  const b = Math.max(0, Math.min(beat, t.singBeats));
  const pts: [number, number][] = [];
  t.segmentBeats.forEach((sb, i) => { if (sb !== null) pts.push([sb, segmentX[i] ?? 0]); });
  if (!pts.length) return b / t.singBeats;
  pts.push([t.singBeats, 1]);
  if (b <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [b0, x0] = pts[i]; const [b1, x1] = pts[i + 1];
    if (b <= b1) return b1 === b0 ? x1 : x0 + ((b - b0) / (b1 - b0)) * (x1 - x0);
  }
  return 1;
}

/** Which line is playing at a song beat, and how far into it. */
export function locate(timeline: TimedLine[], beat: number): { index: number; beatInLine: number } {
  for (let i = timeline.length - 1; i >= 0; i--) if (beat >= timeline[i].startBeat) return { index: i, beatInLine: beat - timeline[i].startBeat };
  return { index: 0, beatInLine: 0 };
}

/** Tap tempo: the average interval of the last taps (at most 8, reset after a 2 s gap). */
export function tapTempo(taps: number[]): number | null {
  const recent: number[] = [];
  for (let i = taps.length - 1; i >= 0; i--) {
    if (recent.length && recent[0] - taps[i] > 2000) break;
    recent.unshift(taps[i]);
    if (recent.length === 8) break;
  }
  if (recent.length < 2) return null;
  const avg = (recent[recent.length - 1] - recent[0]) / (recent.length - 1);
  return Math.round(60000 / avg);
}

/**
 * Karaoke fill per segment (0..1 each) at `beat` beats into the line. A chord's segment starts filling
 * on that chord's downbeat and is full when the next chord starts, so the fill reaches each chord's
 * syllable exactly when the chord starts. Text before the first chord counts as already sung.
 * Lines without chords fill evenly over the line.
 */
export function segmentFills(t: TimedLine, beat: number): number[] {
  const n = t.segmentBeats.length;
  const starts = t.segmentBeats;
  if (!starts.some(b => b !== null)) return starts.map(() => Math.max(0, Math.min(1, beat / t.singBeats)));
  return starts.map((s, i) => {
    if (s === null) return 1;
    let end = t.singBeats;
    for (let j = i + 1; j < n; j++) if (starts[j] !== null) { end = starts[j]!; break; }
    return Math.max(0, Math.min(1, (beat - s) / (end - s || 1)));
  });
}

/**
 * Learn timing: the singer pressed "next line" after `measuredBeats` beats on a line. Split that into sung bars
 * and a rest: a line that took longer than its chords suggest keeps its sung bars and gets the extra as rest;
 * a line that took fewer bars gets that many sung bars and no rest.
 */
export function learnedTiming(defaultBars: number, measuredBeats: number, bpb: number): { bars: number; rest: number } {
  const measured = Math.max(1, Math.round(measuredBeats / bpb));
  return measured >= defaultBars ? { bars: defaultBars, rest: measured - defaultBars } : { bars: measured, rest: 0 };
}
