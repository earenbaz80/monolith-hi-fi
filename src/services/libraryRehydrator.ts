import { Track } from '../types/audio';
import {
  hasDirectoryReadPermission,
  indexAudioFilesByPath,
  normalizeRelativePath,
} from './libraryFolderScanner';
import { LibraryFolderRecord } from './localLibraryDb';

export interface RehydrationResult {
  /** Tracks that now have a playable object URL. */
  resolved: number;
  /** Tracks whose folder needs the user to grant read access again. */
  pending: number;
}

/**
 * Reattaches persisted local tracks to their files without storing a second
 * copy of the audio: the browser holds only metadata plus the directory handle.
 *
 * Permission is never requested here (that needs a user gesture), so tracks in
 * folders whose access expired stay `pending` until the user re-links them.
 */
export async function rehydrateLocalTrackSources(
  tracks: Track[],
  folders: LibraryFolderRecord[],
  onResolved: (trackId: string, objectUrl: string) => void
): Promise<RehydrationResult> {
  const unresolved = tracks.filter(
    (track) => track.sourceType === 'file' && !track.objectUrl && track.sourceFolderId
  );
  if (unresolved.length === 0) return { resolved: 0, pending: 0 };

  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
  let resolved = 0;
  const pendingIds = new Set<string>();

  for (const track of unresolved) {
    const folder = track.sourceFolderId ? foldersById.get(track.sourceFolderId) : undefined;
    if (!folder?.handle || !track.relativePath) {
      pendingIds.add(track.id);
      continue;
    }
    if (!(await hasDirectoryReadPermission(folder.handle))) {
      pendingIds.add(track.id);
      continue;
    }
  }

  const pendingByFolder = new Map<string, Track[]>();
  for (const track of unresolved) {
    if (pendingIds.has(track.id)) continue;
    const folderId = track.sourceFolderId as string;
    const list = pendingByFolder.get(folderId) ?? [];
    list.push(track);
    pendingByFolder.set(folderId, list);
  }

  for (const [folderId, folderTracks] of pendingByFolder) {
    const folder = foldersById.get(folderId);
    if (!folder?.handle) continue;
    try {
      const index = await indexAudioFilesByPath(folder.handle, true);
      for (const track of folderTracks) {
        const key = normalizeRelativePath(track.relativePath ?? '');
        const file = index.get(key);
        if (!file) {
          pendingIds.add(track.id);
          continue;
        }
        onResolved(track.id, URL.createObjectURL(file));
        resolved += 1;
      }
    } catch {
      folderTracks.forEach((track) => pendingIds.add(track.id));
    }
  }

  return { resolved, pending: pendingIds.size };
}
