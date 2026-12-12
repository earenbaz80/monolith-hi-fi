/**
 * Genre the app stamped on every imported row before it read the file's tags.
 * A row still carrying it is waiting for that read, and the marker is how the
 * next start finds the row again, so no write may drop it by accident.
 */
export const LEGACY_LOCAL_GENRE = 'Local Hi-Res';

/** The genre fields a track patch can carry. */
export interface GenrePatchFields {
  genre?: string;
  tagStatus?: 0 | 1;
}

/** The part of a stored row that says whether it still waits for its genre. */
export interface PendingGenreRow {
  track: { genre?: string; tagStatus?: 0 | 1 };
}

/**
 * The row to store when a write replaces the whole row (a saved track, a
 * restored backup).
 *
 * A patch is not the only way to lose the marker: writing the row itself does
 * it too, and that write carries whatever genre the caller had — often none.
 * The stored row is the only thing that knows it was waiting, so the marker is
 * carried over here, the same way a patch keeps it.
 */
export function keepPendingGenreRow<R extends PendingGenreRow>(
  stored: PendingGenreRow | undefined,
  incoming: R
): R {
  if (!stored) return incoming;
  const track = keepPendingGenre(stored.track, incoming.track, false);
  return track === incoming.track ? incoming : { ...incoming, track };
}

/**
 * Keeps a row that waits for its genre waiting.
 *
 * The database keeps the marker until a read settles it. Any other write (an
 * edit, a cover, a play count, a restored backup) that carries no genre must
 * not replace the marker with an empty genre: the row would leave the queue,
 * the pass would never read the file, and the real genre would be lost for
 * good. `readGenre` marks the patches built from a real tag read; those decide
 * the outcome, including the honest answer "the file names no genre".
 */
export function keepPendingGenre<T extends object>(
  existing: { genre?: string },
  patch: T & GenrePatchFields,
  readGenre: boolean
): T & GenrePatchFields {
  if (readGenre || existing.genre !== LEGACY_LOCAL_GENRE) return patch;
  // A patch that names a genre is an answer too, and a better one than the mark.
  if (patch.genre?.trim()) return patch;
  return { ...patch, genre: LEGACY_LOCAL_GENRE, tagStatus: 0 };
}
