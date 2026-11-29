import type { Track } from '../types/audio';
import {
  hasDirectoryReadPermission,
  indexAudioFilesByPath,
  normalizeRelativePath,
} from './libraryFolderScanner';
import type { LibraryFolderRecord } from './localLibraryDb';

/**
 * Reattaches persisted local tracks to their files without storing a second
 * copy of the audio: the browser holds only metadata plus the directory handle.
 *
 * Permission is never requested here (that needs a user gesture), so tracks in
 * folders whose access expired stay without a source until the user re-links
 * them — the library UI offers exactly that through `pendingSourceCount`.
 */
export async function rehydrateLocalTrackSources(
  tracks: Track[],
  folders: LibraryFolderRecord[],
  onResolved: (trackId: string, objectUrl: string) => void
): Promise<void> {
  // Group first: one permission check and one directory walk per folder, not
  // one of each per track.
  const tracksByFolder = new Map<string, Track[]>();
  for (const track of tracks) {
    if (track.sourceType !== 'file' || track.objectUrl) continue;
    if (!track.sourceFolderId || !track.relativePath) continue;
    // SAF tracks carry their own document reference: reading them here would
    // copy the whole library at every start, so the player fetches them on
    // demand instead.
    if (track.nativeDocumentId) continue;
    const group = tracksByFolder.get(track.sourceFolderId) ?? [];
    group.push(track);
    tracksByFolder.set(track.sourceFolderId, group);
  }
  if (tracksByFolder.size === 0) return;

  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));

  for (const [folderId, folderTracks] of tracksByFolder) {
    const handle = foldersById.get(folderId)?.handle;
    if (!handle || !(await hasDirectoryReadPermission(handle))) continue;

    let index: Map<string, File>;
    try {
      index = await indexAudioFilesByPath(handle, true);
    } catch {
      continue;
    }

    for (const track of folderTracks) {
      const file = index.get(normalizeRelativePath(track.relativePath ?? ''));
      if (file) {
        onResolved(track.id, URL.createObjectURL(file));
      }
    }
  }
}
