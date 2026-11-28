import { describe, expect, it } from 'vitest';
import {
  prunePlaylists,
  pruneRecentHistory,
  selectFolderTrackIds,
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

describe('selectFolderTrackIds', () => {
  it('picks the tracks of that folder, in library order', () => {
    expect(
      selectFolderTrackIds(
        [
          { id: 'a', sourceFolderId: 'carpeta-1' },
          { id: 'b', sourceFolderId: 'carpeta-2' },
          { id: 'c', sourceFolderId: 'carpeta-1' },
        ],
        'carpeta-1'
      )
    ).toEqual(['a', 'c']);
  });

  it('does not match a folder whose id merely starts the same', () => {
    expect(
      selectFolderTrackIds([{ id: 'a', sourceFolderId: 'carpeta-10' }], 'carpeta-1')
    ).toEqual([]);
  });

  it('leaves out tracks with no folder', () => {
    expect(selectFolderTrackIds([{ id: 'suelta' }], 'carpeta-1')).toEqual([]);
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
});
