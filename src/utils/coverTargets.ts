import { isGenericAlbum } from './genericNames';
import { isSameAlbum, type AlbumCoverLayout } from './albumCoverLayout';
import { isSameCoverRecord } from './coverRecord';
import type { Track } from '../types/audio';

export interface CoverChangeOptions {
  /** The listener says the picture is wrong: it is replaced, not filled in. */
  replace?: boolean;
  /** How the album groups its picture; `disc` means one cover for the album. */
  layout?: AlbumCoverLayout;
}

/**
 * Whether a cover change made on `source` reaches `row`.
 *
 * Three cases, in the order the cover panel offers them:
 *
 * - The row the action started on always follows.
 * - A download that fills a hole reaches only the rows of the same record that
 *   show no picture yet: a compilation names one album with many artists, so
 *   one artist's picture never lands on another's songs.
 * - A replacement reaches the rows that show the same picture. On a disc the
 *   whole album is one record, and its cover is the album's, so the replacement
 *   reaches every file of it — the files said they carry one picture together.
 *
 * A generic album name ("Unknown Album" and the like) names no record: nothing
 * spreads from it, whatever the layout says.
 */
export function coverChangeReaches(
  source: Track,
  row: Track,
  options: CoverChangeOptions = {}
): boolean {
  if (row.id === source.id) return true;
  if (isGenericAlbum(source.album)) return false;

  const disc = options.layout === 'disc';
  const sameRecord = disc ? isSameAlbum(source, row) : isSameCoverRecord(source, row);
  if (!sameRecord) return false;

  // Filling a hole: only a row that shows nothing takes the new picture.
  if (options.replace !== true) return !row.coverUrl;
  if (disc) return true;

  // The picture a row shows is named by its key when the library has one; two
  // rows of one record hold the same bytes under two different blob URLs.
  return source.localCoverKey
    ? row.localCoverKey === source.localCoverKey
    : row.coverUrl === source.coverUrl;
}
