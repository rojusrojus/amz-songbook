import { describe, expect, it } from 'vitest';
import { parseBarSheet, serializeBarSheet } from '../src/shared/bars';
import { chordPitchClasses } from '../src/shared/chords';
import { alignChords, applyFixes, beatChroma, expectedChords, suggestFixes } from '../src/shared/chordAlign';
import { buildBarTimeline } from '../src/shared/playback';
import { analyzeTempo, downmix } from '../src/shared/tempo';

const SR = 11025;
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }

/** Strum the chords of a sheet as performed: one strum per beat at `bpm`, `shift` semitones up, after 1 s of quiet. */
function perform(cho: string, bpm: number, shift = 0, seed = 1) {
  const sheet = parseBarSheet(cho); const tl = buildBarTimeline(sheet, '4/4');
  const spb = 60 / bpm; const t0 = 1; const r = rng(seed);
  const x = new Float32Array(Math.ceil((t0 + tl.total * spb + 2) * SR));
  const beats: number[] = [];
  let ei = 0; let chord = '';
  for (let b = 0; b < tl.total; b++) {
    while (ei < tl.events.length && tl.events[ei].beat <= b + 1e-6) chord = tl.events[ei++].name;
    const t = t0 + b * spb + (r() - 0.5) * 0.016; beats.push(t0 + b * spb);
    const p = chordPitchClasses(chord)!;
    const notes = [36 + ((p.bass + shift) % 12), ...p.pcs.map(pc => 48 + ((pc + shift) % 12)), ...p.pcs.map(pc => 60 + ((pc + shift) % 12))]; // 36 = C2
    const s0 = Math.round(t * SR); const len = Math.min(x.length - s0, Math.round(SR * spb * 1.3));
    const amp = b % 4 === 0 ? 1 : 0.75;
    for (const m of notes) {
      const f = 440 * 2 ** ((m - 69) / 12); const ph = r() * 6;
      for (let i = 0; i < len; i++) {
        const tt = i / SR; const env = Math.exp(-tt / 0.5) * amp * 0.03;
        x[s0 + i] += env * (Math.sin(2 * Math.PI * f * tt + ph) + 0.5 * Math.sin(4 * Math.PI * f * tt) + 0.25 * Math.sin(6 * Math.PI * f * tt));
      }
    }
    for (let i = 0; i < 200 && s0 + i < x.length; i++) x[s0 + i] += (r() - 0.5) * 0.3 * Math.exp(-i / 40);
  }
  for (let i = 0; i < x.length; i++) x[i] += (r() - 0.5) * 0.002;
  return { x, beats };
}

function compare(written: string, performed: string, opts: { bpm?: number; shift?: number; trackBeats?: boolean } = {}) {
  const bpm = opts.bpm ?? 96;
  const { x, beats: trueBeats } = perform(performed, bpm, opts.shift ?? 0);
  const beats = opts.trackBeats ? analyzeTempo(downmix([x], SR).x, SR, bpm)!.beats : trueBeats;
  const sheet = parseBarSheet(written); const tl = buildBarTimeline(sheet, '4/4');
  const exp = expectedChords(tl); const chroma = beatChroma(x, SR, beats);
  const al = alignChords(exp, chroma)!;
  return { sheet, tl, al, fixes: suggestFixes(sheet, tl, exp, al, chroma) };
}

const head = '{x_bars: 1}\n{time: 4/4}\n';
const WRITTEN = `${head}
{start_of_verse: Verse 1}
| [G]one two | [C]three four | [Em]five six | [D]seven eight |
| [G]one two | [C]three four | [Em]five six | [D]seven eight |
{end_of_verse}
{start_of_chorus: Chorus}
| [C]la la | [G]la la | [Am]la la [D]la la |
| [C]so | - | [G]so | [D]so | [Em]so so | [Bm]end |
{end_of_chorus}
`;

describe('listening, step 2: chords against the bars', () => {
  it('played as written: the chords match and no fixes are suggested', () => {
    const r = compare(WRITTEN, WRITTEN);
    expect(r.al.shift).toBe(0);
    expect(r.al.matched).toBeGreaterThan(0.85);
    expect(r.fixes).toEqual([]);
  });

  for (const bpm of [66, 120, 150]) {
    it(`played as written at ${bpm} BPM, beats found by listening: no fixes`, () => {
      expect(compare(WRITTEN, WRITTEN, { bpm, trackBeats: true }).fixes).toEqual([]);
    });
  }

  const PERFORMED = `${head}
{start_of_verse: Verse 1}
| [G]one two | [C]three four | [Em]five six | [D]seven eight |
| [G]one two | - | [C]three four | [Em]five six | [D]seven eight |
{end_of_verse}
{start_of_chorus: Chorus}
| [C]la la | [G]la la | [Am]la la la [D@4]la |
| [C]so | [G]so | [D]so | (2) [Em]so so | [Bm]end |
{end_of_chorus}
`;
  it('finds a held bar, a chord on beat 4, a bar too many and a 2-beat bar, each in its place', () => {
    const r = compare(WRITTEN, PERFORMED);
    const kinds = r.fixes.map(f => `${f.rowIndex}:${f.kind}`);
    expect(kinds).toEqual(['1:add-bar', '2:move-chord', '3:remove-bar', '3:bar-length']);
    expect(r.fixes.map(f => f.text)).toEqual([
      'Hold G one more bar before C',
      'D on beat 4, not beat 3',
      'G comes 1 bar sooner: drop the held bar of C',
      'The bar before Bm has 2 beats, not 4',
    ]);
  });

  it('accepting all fixes gives the bars as performed, and then nothing more is suggested', () => {
    const r = compare(WRITTEN, PERFORMED);
    const fixed = applyFixes(r.sheet, r.fixes, 4);
    const text = serializeBarSheet(fixed);
    const again = compare(text, PERFORMED);
    expect(again.fixes).toEqual([]);
    const tl = buildBarTimeline(fixed, '4/4');
    expect(tl.total).toBe(buildBarTimeline(parseBarSheet(PERFORMED), '4/4').total);
  });

  it('played with a capo two frets up (or the recording in another key): same fixes, shift +2', () => {
    const r = compare(WRITTEN, PERFORMED, { shift: 2 });
    expect(r.al.shift).toBe(2);
    expect(r.fixes.map(f => `${f.rowIndex}:${f.kind}`)).toEqual(['1:add-bar', '2:move-chord', '3:remove-bar', '3:bar-length']);
  });

  it('a row played twice: a fix only when both times agree', () => {
    const written = `${head}
{start_of_verse: V}
| [G]a | [C]b | [D]c | [G]d | x2
| [Em]e | [C]f | [D]g | [G]h |
{end_of_verse}
`;
    const bothHeld = `${head}
{start_of_verse: V}
| [G]a | - | [C]b | [D]c | [G]d | x2
| [Em]e | [C]f | [D]g | [G]h |
{end_of_verse}
`;
    const onceHeld = `${head}
{start_of_verse: V}
| [G]a | - | [C]b | [D]c | [G]d |
| [G]a | [C]b | [D]c | [G]d |
| [Em]e | [C]f | [D]g | [G]h |
{end_of_verse}
`;
    const both = compare(written, bothHeld);
    expect(both.fixes.map(f => [f.kind, f.times, f.agree])).toEqual([['add-bar', 2, 2]]);
    const once = compare(written, onceHeld);
    expect(once.fixes.filter(f => f.kind !== 'check')).toEqual([]);
  });

  it('a held bar at the start of a row goes to the end of the row before', () => {
    const written = `${head}
| [G]a | [C]b |
| [D]c | [G]d |
`;
    const performed = `${head}
| [G]a | [C]b | - |
| [D]c | [G]d |
`;
    const r = compare(written, performed);
    expect(r.fixes.map(f => f.text)).toEqual(['Hold C one more bar before D']);
    const text = serializeBarSheet(applyFixes(r.sheet, r.fixes, 4));
    expect(text).toMatch(/\| \[C\]b \| - \|\n\| \[D\]c/);
  });

  it('with the beats found by listening (step 1), not given', () => {
    const r = compare(WRITTEN, PERFORMED, { trackBeats: true });
    expect(r.fixes.map(f => `${f.rowIndex}:${f.kind}`)).toEqual(['1:add-bar', '2:move-chord', '3:remove-bar', '3:bar-length']);
  });
});
