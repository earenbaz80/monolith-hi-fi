import type { Track } from '../types/audio';

export type LibrarySortKey = 'added' | 'title' | 'artist' | 'album' | 'plays';

// One collator for the whole sort: building the comparison options on every
// pair turns a list of fourteen thousand into a stall of most of a second.
const compareText = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
}).compare;

const collator = (a: string, b: string) => compareText(a, b);

/**
 * The library is a view, never a rewrite: every key returns a new array and
 * leaves the queue, the playlists and the stored order untouched.
 */
export function sortLibraryTracks(
  tracks: Track[],
  key: LibrarySortKey,
  addedOrder: Map<string, number>
): Track[] {
  if (key === 'added') {
    return [...tracks].sort((a, b) => (addedOrder.get(a.id) ?? 0) - (addedOrder.get(b.id) ?? 0));
  }

  if (key === 'plays') {
    return [...tracks].sort((a, b) => {
      const byCount = (b.playCount ?? 0) - (a.playCount ?? 0);
      if (byCount !== 0) return byCount;
      // Same count: the one played most recently goes first, and a track that
      // was never played sinks below every one that was.
      const byRecency = (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0);
      if (byRecency !== 0) return byRecency;
      return collator(a.title, b.title);
    });
  }

  const field = (track: Track) =>
    key === 'title' ? track.title : key === 'artist' ? track.artist : track.album;

  return [...tracks].sort((a, b) => collator(field(a), field(b)));
}
