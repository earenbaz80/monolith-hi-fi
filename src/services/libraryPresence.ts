import { normalizeRelativePath } from './libraryFolderScanner';

/**
 * Presence reconciliation for linked folders.
 *
 * A rescan only ever added files, so a track whose file was deleted (or moved
 * out of the folder) stayed in the library forever and looked playable. The
 * selector below compares the paths found by a scan against the tracks that
 * point into that folder: absent files are reported as missing, and tracks
 * flagged missing whose file is back are reported for relinking (with the path
 * they reappeared at, in case it moved inside the folder).
 */

export interface PresenceTrack {
  id: string;
  sourceType: string;
  sourceFolderId?: string;
  relativePath?: string;
  fileSignature?: string;
  sourceMissing?: boolean;
}

export interface ScannedFileEntry {
  file: File;
  /** Path relative to the scanned folder root. */
  relativePath: string;
  fileSignature: string;
}

export interface RelinkEntry {
  trackId: string;
  file: File;
  /** Path to persist; differs from the stored one when the file moved. */
  relativePath: string;
  fileSignature: string;
}

export interface PresenceUpdate {
  missingTrackIds: string[];
  relink: RelinkEntry[];
}

/**
 * Only tracks that belong to `folderId` and can be located by path or by
 * signature take part: an imported file with neither cannot be proven missing.
 */
export function selectPresenceUpdates(params: {
  tracks: PresenceTrack[];
  folderId: string;
  files: ScannedFileEntry[];
}): PresenceUpdate {
  const byPath = new Map<string, ScannedFileEntry>();
  const bySignature = new Map<string, ScannedFileEntry>();
  for (const entry of params.files) {
    const path = normalizeRelativePath(entry.relativePath);
    if (path) byPath.set(path, entry);
    if (entry.fileSignature) bySignature.set(entry.fileSignature, entry);
  }

  const missingTrackIds: string[] = [];
  const relink: RelinkEntry[] = [];

  for (const track of params.tracks) {
    if (track.sourceType !== 'file' || track.sourceFolderId !== params.folderId) {
      continue;
    }

    const storedPath = track.relativePath ? normalizeRelativePath(track.relativePath) : '';
    const match =
      (storedPath ? byPath.get(storedPath) : undefined) ??
      (track.fileSignature ? bySignature.get(track.fileSignature) : undefined);

    if (match) {
      if (track.sourceMissing) {
        relink.push({
          trackId: track.id,
          file: match.file,
          relativePath: normalizeRelativePath(match.relativePath),
          fileSignature: match.fileSignature,
        });
      }
      continue;
    }

    if (storedPath || track.fileSignature) {
      missingTrackIds.push(track.id);
    }
  }

  return { missingTrackIds, relink };
}
