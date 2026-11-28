import type { Playlist, RecentPlaybackEntry, Track } from '../types/audio';

/**
 * Bulk cleanup of tracks whose file disappeared.
 *
 * `sourceMissing` tracks stay in the library on purpose: a reconnect brings
 * them back. But a library copied without those files ends up as a list of dead
 * rows that could only be deleted one by one. These helpers compute, without
 * touching React or IndexedDB, what a single "remove the missing tracks" action
 * changes.
 */

export function selectMissingTrackIds(
  tracks: Pick<Track, 'id' | 'sourceMissing'>[]
): string[] {
  return tracks.filter((track) => track.sourceMissing).map((track) => track.id);
}

/**
 * Playlists keep their name and order; only the removed ids leave, and only the
 * lists that actually held one are marked as updated.
 */
export function prunePlaylists(
  playlists: Playlist[],
  removedIds: ReadonlySet<string>,
  now: number
): Playlist[] {
  if (removedIds.size === 0) return playlists;
  return playlists.map((playlist) => {
    if (!playlist.trackIds.some((id) => removedIds.has(id))) return playlist;
    return {
      ...playlist,
      trackIds: playlist.trackIds.filter((id) => !removedIds.has(id)),
      updatedAt: now,
    };
  });
}

/** Dropped entries cannot be resumed: their track no longer exists. */
export function pruneRecentHistory(
  recentHistory: RecentPlaybackEntry[],
  removedIds: ReadonlySet<string>
): RecentPlaybackEntry[] {
  if (removedIds.size === 0) return recentHistory;
  return recentHistory.filter((entry) => !removedIds.has(entry.trackId));
}
