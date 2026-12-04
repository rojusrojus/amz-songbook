import { describe, expect, it } from 'vitest';
import { beatAt, clockOffset, deviceName, type PlayState } from '../src/shared/sync';

const state: PlayState = { leader: 'Mac', slug: 's', playing: true, anchorMs: 10_000, anchorBeat: -4, rate: 2, bpm: 120, trim: 1, countTo: 0, countLead: 4, stopAt: 64, seq: 1 };

describe('shared playback clock', () => {
  it('every device computes the same beat from the Mac time', () => {
    expect(beatAt(state, 10_000)).toBe(-4); // count-in starts
    expect(beatAt(state, 12_000)).toBe(0); // song starts 2 s later at 120 BPM
    expect(beatAt(state, 13_250)).toBe(2.5);
    expect(beatAt({ ...state, playing: false, anchorBeat: 7 }, 99_999)).toBe(7);
  });
  it('a follower whose clock is 3.2 s behind, over a jittery network, finds the offset within a few ms', () => {
    const trueOffset = 3200; const samples: [number, number, number][] = [];
    let t = 1000;
    for (const [up, down] of [[4, 5], [30, 2], [3, 3], [12, 40], [2, 4], [6, 6]]) {
      const t0 = t; const mac = t0 + up + trueOffset; const t1 = t0 + up + down;
      samples.push([t0, mac, t1]); t += 100;
    }
    const r = clockOffset(samples);
    expect(Math.abs(r.offset - trueOffset)).toBeLessThanOrEqual(3);
    expect(r.rtt).toBe(6);
    // So the follower's beat is the leader's beat, within ~6 ms × 2 beats/s = 0.012 beat.
    const followerLocalNow = 9_000; // = Mac 12 200
    expect(Math.abs(beatAt(state, followerLocalNow + r.offset) - beatAt(state, followerLocalNow + trueOffset))).toBeLessThan(0.01);
  });
  it('device names', () => {
    expect(deviceName('anything', true)).toBe('Mac');
    expect(deviceName('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', false)).toBe('iPad');
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', false)).toBe('iPhone');
  });
});
