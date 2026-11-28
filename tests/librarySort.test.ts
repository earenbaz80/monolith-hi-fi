import { describe, expect, it } from 'vitest';
import type { Track } from '../src/types/audio';
import { sortLibraryTracks } from '../src/utils/librarySort';

function track(overrides: Partial<Track> = {}): Track {
  return {
    id: 'a',
    indexLabel: '01',
    title: 'A',
    artist: 'Artist',
    album: 'Album',
    duration: 100,
    format: 'FLAC',
    sampleRate: '48kHz',
    bitDepth: '24-bit',
    genre: '',
    notes: '',
    sourceType: 'file',
    ...overrides,
  };
}

const order = (tracks: Track[]) => tracks.map((entry) => entry.id);

describe('sortLibraryTracks', () => {
  it('follows the stored order for "added"', () => {
    const tracks = [track({ id: 'b' }), track({ id: 'a' })];
    const added = new Map([
      ['a', 0],
      ['b', 1],
    ]);

    expect(order(sortLibraryTracks(tracks, 'added', added))).toEqual(['a', 'b']);
  });

  it('sorts titles numerically instead of lexically', () => {
    const tracks = [track({ id: 'ten', title: 'Pista 10' }), track({ id: 'two', title: 'Pista 2' })];

    expect(order(sortLibraryTracks(tracks, 'title', new Map()))).toEqual(['two', 'ten']);
  });

  it('sorts by artist and album without touching the input', () => {
    const tracks = [
      track({ id: 'z', artist: 'Zeta', album: 'Second' }),
      track({ id: 'a', artist: 'Alfa', album: 'First' }),
    ];
    const snapshot = order(tracks);

    expect(order(sortLibraryTracks(tracks, 'artist', new Map()))).toEqual(['a', 'z']);
    expect(order(sortLibraryTracks(tracks, 'album', new Map()))).toEqual(['a', 'z']);
    expect(order(tracks)).toEqual(snapshot);
  });

  it('puts the most played first and never played last', () => {
    const tracks = [
      track({ id: 'never' }),
      track({ id: 'five', playCount: 5 }),
      track({ id: 'twelve', playCount: 12 }),
    ];

    expect(order(sortLibraryTracks(tracks, 'plays', new Map()))).toEqual(['twelve', 'five', 'never']);
  });

  it('breaks a tie by the most recent play', () => {
    const tracks = [
      track({ id: 'old', playCount: 3, lastPlayedAt: 100 }),
      track({ id: 'new', playCount: 3, lastPlayedAt: 900 }),
    ];

    expect(order(sortLibraryTracks(tracks, 'plays', new Map()))).toEqual(['new', 'old']);
  });

  it('breaks a full tie by title and keeps it deterministic', () => {
    const tracks = [track({ id: 'b', title: 'Beta' }), track({ id: 'a', title: 'Alpha' })];

    expect(order(sortLibraryTracks(tracks, 'plays', new Map()))).toEqual(['a', 'b']);
  });

  it('handles an empty library', () => {
    expect(sortLibraryTracks([], 'plays', new Map())).toEqual([]);
  });
});
