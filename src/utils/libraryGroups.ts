import type { Track } from '../types/audio';
import { normalizeSearchText } from '../services/librarySearch';

/**
 * Grouped library views: one card per record, artist, genre or folder, the way
 * a folder-based player browses, instead of one row per file.
 */

export type LibraryView = 'songs' | 'albums' | 'artists' | 'genres' | 'folders';

export const LIBRARY_VIEWS: readonly LibraryView[] = [
  'songs',
  'albums',
  'artists',
  'genres',
  'folders',
];

export interface LibraryGroup {
  /** Stable identity of the group inside its view. */
  key: string;
  /** Album, artist, genre or folder name; empty when the tag was missing. */
  name: string;
  /** Artist of the first track, shown under an album card. */
  artist: string;
  /** Art of the first member that has one; a genre card keeps its first track's. */
  coverUrl?: string;
  trackIds: string[];
}

const collator = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

type GroupableTrack = Pick<
  Track,
  'id' | 'artist' | 'album' | 'genre' | 'coverUrl' | 'relativePath'
>;

function build(
  tracks: readonly GroupableTrack[],
  identity: (track: GroupableTrack) => { key: string; name: string },
  /** Keeps the art of the first track, even when a later one has another. */
  firstCoverOnly = false
): LibraryGroup[] {
  const groups = new Map<string, LibraryGroup>();
  for (const track of tracks) {
    const { key, name } = identity(track);
    let group = groups.get(key);
    if (!group) {
      group = { key, name, artist: track.artist, trackIds: [] };
      groups.set(key, group);
    }
    if (!group.coverUrl && track.coverUrl && (!firstCoverOnly || group.trackIds.length === 0)) {
      group.coverUrl = track.coverUrl;
    }
    group.trackIds.push(track.id);
  }
  return [...groups.values()].sort(
    (a, b) => collator(a.name, b.name) || collator(a.artist, b.artist)
  );
}

/**
 * Albums are grouped by name and artist: two artists can name a record the
 * same way, and the grid must not merge their tracks.
 */
export function groupTracksByAlbum(tracks: readonly GroupableTrack[]): LibraryGroup[] {
  return build(tracks, (track) => ({
    key: `${normalizeSearchText(track.artist)}\u0000${normalizeSearchText(track.album)}`,
    name: track.album,
  }));
}

export function groupTracksByArtist(tracks: readonly GroupableTrack[]): LibraryGroup[] {
  return build(tracks, (track) => ({ key: normalizeSearchText(track.artist), name: track.artist }));
}

/**
 * Genres follow the `genre` tag as written, so "Rock" and "rock" are one card.
 * The card shows the art of its first track, like the genre grid it copies.
 */
export function groupTracksByGenre(tracks: readonly GroupableTrack[]): LibraryGroup[] {
  return build(
    tracks,
    (track) => ({ key: normalizeSearchText(track.genre), name: track.genre }),
    true
  );
}

export function groupTracksByFolder(tracks: readonly GroupableTrack[]): LibraryGroup[] {
  return build(tracks, (track) => {
    const path = track.relativePath?.replace(/\\/g, '/').trim() ?? '';
    const cut = path.lastIndexOf('/');
    const folder = cut > 0 ? path.slice(0, cut) : '';
    return { key: folder || '\u0000', name: folder };
  });
}

/**
 * Covers the grid still has to ask for: every member of a card without art,
 * because the stored picture can be on any track of the record and the first
 * one alone leaves the card blank.
 */
export function pendingCoverIds<T extends Pick<Track, 'id' | 'coverUrl'>>(
  groups: readonly LibraryGroup[],
  tracksById: ReadonlyMap<string, T>
): string[] {
  const ids: string[] = [];
  groups.forEach((group) => {
    group.trackIds.forEach((id) => {
      const track = tracksById.get(id);
      if (track && !track.coverUrl) ids.push(id);
    });
  });
  return ids;
}
