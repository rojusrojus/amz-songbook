import { describe, expect, it } from 'vitest';
import { matchesSearch } from '../src/shared/search';

describe('library search', () => {
  it('artist and title in any order', () => {
    expect(matchesSearch('radiohead creep', 'Creep', 'Radiohead')).toBe(true);
    expect(matchesSearch('creep radiohead', 'Creep', 'Radiohead')).toBe(true);
    expect(matchesSearch('Radio', 'Creep', 'Radiohead')).toBe(true);
  });
  it('every word must match', () => {
    expect(matchesSearch('radiohead karma', 'Creep', 'Radiohead')).toBe(false);
  });
  it('ignores case, accents and punctuation', () => {
    expect(matchesSearch('beyonce', 'Halo', 'Beyoncé')).toBe(true);
    expect(matchesSearch('acdc', 'Thunderstruck', 'AC/DC')).toBe(true);
    expect(matchesSearch('dont', "Don't Look Back in Anger", 'Oasis')).toBe(true);
    expect(matchesSearch('zalgiris', 'Žalgiris', 'Test')).toBe(true);
  });
  it('an empty search shows everything', () => {
    expect(matchesSearch('  ', 'Creep', 'Radiohead')).toBe(true);
  });
});
