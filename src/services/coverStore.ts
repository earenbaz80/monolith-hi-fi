import { downloadCoverBlob } from './mediaLookup';
import { hasLocalTrackCover, saveLocalTrackCover } from './localLibraryDb';

/**
 * Downloads an online cover and keeps its bytes in the library database.
 *
 * Covers used to be remembered only as a remote URL, so the library fell back
 * to the placeholder artwork as soon as the device went offline. Persisting the
 * blob makes the local library render itself with no network, like the audio.
 *
 * The stored check runs before the fetch: a track that already has bytes keeps
 * them, so asking for its cover again costs a database read, not a download.
 */
export async function persistCoverBlob(trackId: string, remoteUrl: string): Promise<boolean> {
  if (await hasLocalTrackCover(trackId)) return true;
  const blob = await downloadCoverBlob(remoteUrl);
  if (!blob) return false;
  return saveLocalTrackCover(trackId, blob);
}
