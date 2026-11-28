import { describe, expect, it } from 'vitest';
import {
  prunePlaylists,
  pruneRecentHistory,
  selectMissingTrackIds,
} from '../src/services/libraryCleanup';
import type { Playlist, RecentPlaybackEntry } from '../src/types/audio';

const NOW = 1_700_000_500_000;

function playlist(id: string, trackIds: string[], updatedAt = 1): Playlist {
  return { id, name: id, trackIds, createdAt: 1, updatedAt };
}

describe('selectMissingTrackIds', () => {
  it('picks only the tracks the scan could not find, in library order', () => {
    expect(
      selectMissingTrackIds([
        { id: 'a' },
        { id: 'b', sourceMissing: true },
        { id: 'c' },
        { id: 'd', sourceMissing: true },
      ])
    ).toEqual(['b', 'd']);
  });

  it('returns nothing when every track is present', () => {
    expect(selectMissingTrackIds([{ id: 'a' }, { id: 'b', sourceMissing: false }])).toEqual([]);
  });

  it('returns nothing for an empty library', () => {
    expect(selectMissingTrackIds([])).toEqual([]);
  });
});

describe('prunePlaylists', () => {
  it('removes the ids and marks only the lists that held one', () => {
    const untouched = playlist('libre', ['x'], 10);
    const result = prunePlaylists(
      [playlist('mixtape', ['a', 'b', 'c'], 10), untouched],
      new Set(['b']),
      NOW
    );

    expect(result[0].trackIds).toEqual(['a', 'c']);
    expect(result[0].updatedAt).toBe(NOW);
    expect(result[1]).toBe(untouched);
  });

  it('keeps the list when all of its tracks are removed', () => {
    const result = prunePlaylists([playlist('mixtape', ['a'])], new Set(['a']), NOW);

    expect(result).toHaveLength(1);
    expect(result[0].trackIds).toEqual([]);
    expect(result[0].name).toBe('mixtape');
  });

  it('returns the same array when nothing is removed', () => {
    const playlists = [playlist('mixtape', ['a'])];

    expect(prunePlaylists(playlists, new Set(), NOW)).toBe(playlists);
  });
});

describe('pruneRecentHistory', () => {
  it('drops the sessions of the removed tracks and keeps the rest', () => {
    const kept: RecentPlaybackEntry = { trackId: 'a', playedAt: 1, resumeAt: 12 };
    const result = pruneRecentHistory(
      [kept, { trackId: 'b', playedAt: 2, resumeAt: 0 }],
      new Set(['b'])
    );

    expect(result).toEqual([kept]);
  });

  it('returns the same array when nothing is removed', () => {
    const history: RecentPlaybackEntry[] = [{ trackId: 'a', playedAt: 1, resumeAt: 0 }];

    expect(pruneRecentHistory(history, new Set())).toBe(history);
  });
});
