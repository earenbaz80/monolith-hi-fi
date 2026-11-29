import type { Track } from '../types/audio';

/**
 * Library search and quick filters.
 *
 * The list was searchable only by title, artist and album, which is not how a
 * linked folder is browsed: the album lives in the folder name and the track is
 * often identified by its file. The haystack therefore includes the file name
 * and the relative path, and the quick filters answer the questions the library
 * already knew the answer to (missing, without cover, without lyrics).
 */

export type LibraryQuickFilter = 'missing' | 'noCover' | 'noLyrics' | 'favorite';

export const LIBRARY_QUICK_FILTERS: readonly LibraryQuickFilter[] = [
  'missing',
  'noCover',
  'noLyrics',
  'favorite',
];

export type SearchableTrack = Pick<
  Track,
  | 'id'
  | 'title'
  | 'artist'
  | 'album'
  | 'fileName'
  | 'relativePath'
  | 'notes'
  | 'sourceMissing'
  | 'coverUrl'
  | 'lyrics'
  | 'syncedLyrics'
>;

/**
 * Case- and diacritic-insensitive form used by every comparison, so "album"
 * matches "Álbum" and "nino" matches "Niño".
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Name of the source file. Stored on newer imports; older records carry it in
 * the note written at import time, or keep it as the last segment of the path.
 */
export function trackFileName(track: Pick<SearchableTrack, 'fileName' | 'relativePath' | 'notes'>): string {
  if (track.fileName) return track.fileName;
  const path = track.relativePath?.trim();
  if (path) {
    const segment = path.split(/[\\/]/).pop();
    if (segment) return segment;
  }
  const legacy = /\(([^()]+)\)/.exec(track.notes ?? '');
  return legacy ? legacy[1] : '';
}

export function matchesLibraryQuery(
  track: SearchableTrack,
  query: string
): boolean {
  const needle = normalizeSearchText(query.trim());
  if (!needle) return true;
  const haystack = normalizeSearchText(
    [track.title, track.artist, track.album, trackFileName(track), track.relativePath ?? ''].join(
      ' '
    )
  );
  return haystack.includes(needle);
}

/**
 * Filters are combined: a track has to satisfy every one that is on. Favourites
 * are not a property of the track, so the ids arrive apart; without them the
 * filter matches nothing, which is what an empty favourites list means.
 */
export function matchesQuickFilters(
  track: Pick<
    SearchableTrack,
    'id' | 'sourceMissing' | 'coverUrl' | 'lyrics' | 'syncedLyrics'
  >,
  filters: readonly LibraryQuickFilter[],
  favoriteIds?: ReadonlySet<string>
): boolean {
  return filters.every((filter) => {
    if (filter === 'missing') return Boolean(track.sourceMissing);
    if (filter === 'noCover') return !track.coverUrl;
    if (filter === 'favorite') return favoriteIds?.has(track.id) ?? false;
    return !track.lyrics && !track.syncedLyrics;
  });
}

export function filterLibraryTracks<T extends SearchableTrack>(
  tracks: readonly T[],
  query: string,
  filters: readonly LibraryQuickFilter[] = [],
  favoriteIds?: ReadonlySet<string>
): T[] {
  return tracks.filter(
    (track) =>
      matchesQuickFilters(track, filters, favoriteIds) && matchesLibraryQuery(track, query)
  );
}

/**
 * One record as a long press on a cover sees it: same album and same artist.
 * The album name alone is not enough, because two artists can name a record the
 * same way and the jump would then mix both.
 */
export interface AlbumFocus {
  album: string;
  artist: string;
}

/** The album a cover opens, or the whole list when there is no focus. */
export function filterTracksByAlbum<T extends Pick<SearchableTrack, 'album' | 'artist'>>(
  tracks: readonly T[],
  focus: AlbumFocus | null
): T[] {
  if (!focus) return tracks.slice();
  return tracks.filter(
    (track) => track.album === focus.album && track.artist === focus.artist
  );
}
