import { downloadCoverBlob } from './mediaLookup';
import { coverKeyFor, hasLocalTrackCover, saveLocalTrackCover } from './localLibraryDb';

/**
 * Downloads an online cover and keeps its bytes in the library database.
 *
 * Covers used to be remembered only as a remote URL, so the library fell back
 * to the placeholder artwork as soon as the device went offline. Persisting the
 * blob makes the local library render itself with no network, like the audio.
 *
 * `keep` says the row already shows this same picture, so the bytes it holds
 * are already this one: the check runs before the fetch and costs a database
 * read, not a download. Every other row stores the new bytes, even when it
 * already holds some: those belong to a different picture (the art inside the
 * file, most often), and leaving them in place makes the row claim a picture it
 * does not show, which is what an undo would then bring back. `replace` always
 * stores.
 *
 * Returns the content key of the stored picture, or null when it stored
 * nothing (bytes already there, or the download failed), so the caller can keep
 * the row's key pointing at the art it now shows.
 */
export async function persistCoverBlob(
  trackId: string,
  remoteUrl: string,
  options?: { replace?: boolean; keep?: boolean },
): Promise<string | null> {
  if (!options?.replace && options?.keep && (await hasLocalTrackCover(trackId))) return null;
  const blob = await downloadCoverBlob(remoteUrl);
  if (!blob) return null;
  const key = await coverKeyFor(blob);
  const stored = await saveLocalTrackCover(trackId, blob);
  return stored ? key : null;
}
