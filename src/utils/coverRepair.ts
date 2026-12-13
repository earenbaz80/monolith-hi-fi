import type { Track } from '../types/audio';
import type { CoverActionResult } from './coverUndo';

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
 *
 * Downloads from before `coverOrigin` was stored carry no origin. Their undo
 * tells the difference: a non-empty undo means the download replaced a picture
 * the row already showed, which is the listener's action, so the row is left
 * alone. An empty undo is a hole the app filled by itself, so it stays a
 * candidate.
 */
export function showsWrongCover(track: Track): boolean {
  if (track.sourceType !== 'file') return false;
  const origin = track.coverOrigin ?? (hasSnapshot(track.coverUndo) ? 'user' : 'auto');
  if (origin === 'user') return false;
  if (track.coverChecked) return false;
  if (track.coverSource !== 'online') return false;
  // A key already read from the file settles it without opening the file
  // again: the same key is the same picture, another key is the wrong one.
  if (track.artKey) return track.artKey !== track.localCoverKey;
  return true;
}

/** Whether a snapshot names a picture the row showed. `{}` means it had none. */
function hasSnapshot(undo: Track['coverUndo']): boolean {
  return Boolean(undo && (undo.key || undo.remoteUrl));
}

/** The picture a file answered with, or why it gave none. */
export type PictureRead =
  | { status: 'art'; blob: Blob }
  | { status: 'none' }
  /** The file could not be read: its picture is unknown, not absent. */
  | { status: 'error' };

/** The same read, with the content key that names the picture. */
export type FileCoverRead =
  | { status: 'art'; blob: Blob; key: string }
  | { status: 'none' }
  | { status: 'error' };

/**
 * One file read, with a failure kept apart from an empty file.
 *
 * A thrown read is not an answer about the file: it says the question has to
 * be asked again, so it becomes `error` instead of an empty `none`.
 */
export async function readPicture(read: () => Promise<Blob | null>): Promise<PictureRead> {
  try {
    const blob = await read();
    return blob ? { status: 'art', blob } : { status: 'none' };
  } catch {
    return { status: 'error' };
  }
}

/**
 * The answer for a restore whose files offered no picture.
 *
 * A file read without a picture settles the row. A file that could not be
 * read settles nothing: the same row is asked again on the next start.
 */
export function missingArtResult(
  reads: readonly PictureRead[]
): Extract<CoverActionResult, 'no-art' | 'read-error'> {
  return reads.some((read) => read.status === 'error') ? 'read-error' : 'no-art';
}

/**
 * The record write that settles a row, or null when the pass must ask again.
 *
 * Only a file that was read and had no picture settles the row. The write names
 * the check alone, so the picture the row shows is never part of it.
 */
export function coverRepairPatch(
  result: CoverActionResult | undefined
): { coverChecked: true } | null {
  return result === 'no-art' ? { coverChecked: true } : null;
}
