import { describe, expect, it } from 'vitest';
import { coverFor, normName, youtubeIdOf, type Cover } from '../src/shared/covers';

describe('AMZ covers', () => {
  it('reads the video id from any YouTube link', () => {
    const id = 'dQw4w9WgXcQ';
    for (const u of [id, `https://www.youtube.com/watch?v=${id}&t=10s`, `https://youtu.be/${id}?si=abc`, `youtube.com/shorts/${id}`,
      `https://m.youtube.com/watch?v=${id}`, `https://www.youtube.com/embed/${id}`, `https://music.youtube.com/watch?v=${id}&list=x`, `https://www.youtube.com/live/${id}`])
      expect(youtubeIdOf(u), u).toBe(id);
    for (const u of ['', 'hello', 'https://vimeo.com/123', 'https://www.youtube.com/channel/UCabc', `https://example.com/watch?v=${id}`]) expect(youtubeIdOf(u), u).toBeNull();
  });

  it('matches a song to its cover by title and artist', () => {
    const covers: Cover[] = [
      { id: '1', title: 'Fast Car', artist: 'Tracy Chapman', youtubeId: 'aaaaaaaaaaa', releasedOn: null },
      { id: '2', title: 'Don’t Stop Me Now (Live)', artist: 'Queen', youtubeId: 'bbbbbbbbbbb', releasedOn: null },
      { id: '3', title: 'Creep', artist: 'Radiohead', youtubeId: 'ccccccccccc', releasedOn: null },
    ];
    expect(coverFor(covers, { title: 'fast car', artist: 'Tracy Chapman' })?.id).toBe('1');
    expect(coverFor(covers, { title: "Don't Stop Me Now", artist: 'Queen' })?.id).toBe('2');
    expect(coverFor(covers, { title: 'Creep', artist: 'Radiohead feat. Someone' })?.id).toBe('3');
    expect(coverFor(covers, { title: 'Creep', artist: 'TLC' })).toBeNull(); // same title, another song
    expect(coverFor(covers, { title: 'Fast Car', artist: '' })?.id).toBe('1');
    expect(coverFor(covers, { title: '', artist: 'Queen' })).toBeNull();
    expect(normName('The Beatles & Friends')).toBe('beatles and friends');
  });
});
