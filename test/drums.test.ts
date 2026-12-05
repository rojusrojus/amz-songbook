import { describe, expect, it } from 'vitest';
import { hitsAtTick, laneSteps, parseGroove, PRESETS, setSub, stepAt, stepLabels, toggleHit } from '../src/shared/drums';
import { grooveFor, newDrumsPart, parseParts, serializeParts } from '../src/shared/parts';

const on = (s: boolean[]) => s.map((b, i) => (b ? i : -1)).filter(i => i >= 0);

describe('drums', () => {
  it('rock in 4/4: hats on every eighth, snare on 2 and 4, kick on 1 and 3', () => {
    const g = PRESETS[0].make(4);
    expect(on(laneSteps(g, 'hh', 4))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(on(laneSteps(g, 'sn', 4))).toEqual([2, 6]);
    expect(on(laneSteps(g, 'kick', 4))).toEqual([0, 4]);
  });
  it('6/8 counts in triplets of two beats', () => {
    const g = PRESETS[0].make(2, '6/8');
    expect(g.sub).toBe(3);
    expect(stepLabels(3, 2)).toEqual(['1', 't', 'l', '2', 't', 'l']);
    expect(on(laneSteps(g, 'sn', 2))).toEqual([3]);
  });
  it('toggles a hit, and drops the preset name once edited', () => {
    const g = toggleHit(PRESETS[0].make(4), 'kick', 5, 4);
    expect(on(laneSteps(g, 'kick', 4))).toEqual([0, 4, 5]);
    expect(g.name).toBeUndefined();
    expect(toggleHit(toggleHit(g, 'tom', 1, 4), 'tom', 1, 4).hits.tom).toBeUndefined();
  });
  it('eighths to sixteenths keeps every hit in place; to triplets keeps those on the beat', () => {
    const g = PRESETS[0].make(4);
    const s = setSub(g, 4, 4);
    expect(on(laneSteps(s, 'sn', 4))).toEqual([4, 12]);
    expect(on(laneSteps(s, 'hh', 4))).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(on(laneSteps(setSub(g, 3, 4), 'hh', 4))).toEqual([0, 3, 6, 9]);
  });
  it('the step playing at a point in the bar', () => {
    const g = PRESETS[0].make(4);
    expect(stepAt(g, 0, 4)).toBe(0); expect(stepAt(g, 1.49, 4)).toBe(2); expect(stepAt(g, 1.5, 4)).toBe(3); expect(stepAt(g, 4, 4)).toBe(7);
  });
  it('a part plays its own groove or the song one; saved and read back; junk dropped', () => {
    const d = newDrumsPart(4);
    d.grooves.Chorus = PRESETS[2].make(4);
    expect(grooveFor(d, 'Chorus').name).toBe('floor');
    expect(grooveFor(d, 'Verse').name).toBe('rock');
    const back = parseParts(serializeParts({ drums: d })).drums!;
    expect(back.grooves.Chorus.hits).toEqual(d.grooves.Chorus.hits);
    expect(parseGroove({ sub: 7, hits: { kick: 'x<script>x', bogus: 'xxx' } })).toEqual({ sub: 2, hits: { kick: 'x--------x' } });
  });
  it('through the metronome: which drums hit on each tick of a beat', () => {
    const g = PRESETS[0].make(4); // rock, eighths
    expect(hitsAtTick(g, 4, 0, 0)).toEqual(['hh', 'kick']);
    expect(hitsAtTick(g, 4, 0, 6)).toEqual(['hh']);
    expect(hitsAtTick(g, 4, 0, 3)).toEqual([]);
    expect(hitsAtTick(g, 4, 1, 0)).toEqual(['hh', 'sn']);
    const sh = PRESETS[3].make(4); // shuffle, triplets: hats on 1 and "let"
    expect(hitsAtTick(sh, 4, 0, 4)).toEqual([]);
    expect(hitsAtTick(sh, 4, 0, 8)).toEqual(['hh']);
  });
});
