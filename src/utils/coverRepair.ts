import type { Track } from '../types/audio';

/**
 * Whether a row may be showing a cover the app guessed wrong.
 *
 * The picture inside a file came with the music, so it is the reference for a
 * local track: a downloaded picture that differs from it is the wrong one. The
 * row is only a candidate until the file is read, because a file that carries
 * no picture keeps its download.
 *
 * Two rows are never touched: one whose picture the listener chose (asking for
 * another cover is a decision, not a guess), and one whose file was already
 * compared and had nothing to offer.
 */
export function showsWrongCover(track: Track): boolean {
  if (track.sourceType !== 'file') return false;
  if (track.coverOrigin === 'user') return false;
  if (track.coverChecked) return false;
  if (track.coverSource !== 'online') return false;
  // A key already read from the file settles it without opening the file
  // again: the same key is the same picture, another key is the wrong one.
  if (track.artKey) return track.artKey !== track.localCoverKey;
  return true;
}
