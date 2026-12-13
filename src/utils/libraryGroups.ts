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
  /** Album whose tracks name different artists and carry no album artist. */
  variousArtists?: boolean;
  /** Art of the first member that has one; a genre card keeps its first track's. */
  coverUrl?: string;
  trackIds: string[];
}

// One collator for the whole grouping: building the comparison options on
// every pair costs a stall on a big library.
const compareText = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
}).compare;

type GroupableTrack = Pick<
  Track,
  'id' | 'artist' | 'album' | 'albumArtist' | 'genre' | 'coverUrl' | 'relativePath'
>;

/** Folder that holds a track: the part of its path before the file name. */
function folderOf(track: GroupableTrack): string {
  const path = track.relativePath?.replace(/\\/g, '/').trim() ?? '';
  const cut = path.lastIndexOf('/');
  return cut > 0 ? path.slice(0, cut) : '';
}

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
    (a, b) => compareText(a.name, b.name) || compareText(a.artist, b.artist)
  );
}

/**
 * One card per record.
 *
 * The album artist says which record a track belongs to and joins a record
 * that lives in more than one folder. It is trusted only when the whole album
 * names one: some taggers write the track artist there, and trusting that
 * would split a compilation into as many cards as artists. In that case the
 * folder the files share decides, so the compilation stays one card. Only a
 * track with neither falls back to its own artist.
 */
export function groupTracksByAlbum(tracks: readonly GroupableTrack[]): LibraryGroup[] {
  // One album artist per album name, and only when every track agrees.
  const albumArtists = new Map<string, Set<string>>();
  for (const track of tracks) {
    const albumArtist = track.albumArtist?.trim();
    if (!albumArtist) continue;
    const albumKey = normalizeSearchText(track.album.trim());
    const named = albumArtists.get(albumKey) ?? new Set<string>();
    named.add(albumArtist);
    albumArtists.set(albumKey, named);
  }

  const groups = new Map<string, LibraryGroup & { artists: Set<string> }>();
  for (const track of tracks) {
    const albumKey = normalizeSearchText(track.album.trim());
    const named = albumArtists.get(albumKey);
    const albumArtist = named?.size === 1 ? [...named][0] : '';
    const folder = folderOf(track);
    const owner = albumArtist
      ? `artist:${normalizeSearchText(albumArtist)}`
      : folder
        ? `folder:${normalizeSearchText(folder)}`
        : `artist:${normalizeSearchText(track.artist)}`;
    const key = `${albumKey}\u0000${owner}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, name: track.album, artist: albumArtist, trackIds: [], artists: new Set() };
      groups.set(key, group);
    }
    group.artists.add(track.artist.trim());
    if (!group.coverUrl && track.coverUrl) group.coverUrl = track.coverUrl;
    group.trackIds.push(track.id);
  }
  return [...groups.values()]
    .map(({ artists, ...group }) => ({
      ...group,
      // A record with mixed artists and no album artist tag leaves the subtitle
      // empty and flags itself, so the view can say "Various artists" instead of
      // calling the record unknown.
      artist: group.artist || (artists.size === 1 ? [...artists][0] : ''),
      variousArtists: !group.artist && artists.size > 1,
    }))
    .sort((a, b) => compareText(a.name, b.name) || compareText(a.artist, b.artist));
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
    const folder = folderOf(track);
    return { key: folder || '\u0000', name: folder };
  });
}


