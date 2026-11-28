import { fileSignaturesMatch, isLegacyFileSignature } from './fileSignature';
import { normalizeRelativePath } from './libraryFolderScanner';

/**
 * Presence reconciliation for linked folders.
 *
 * A rescan only ever added files, so a track whose file was deleted (or moved
 * out of the folder) stayed in the library forever and looked playable, and a
 * file edited in place kept its old identity because the signature ignored the
 * modification time. The selector below compares the paths found by a scan
 * against the tracks that point into that folder and reports three things:
 * files that are gone, files that came back, and files whose signature changed
 * (edited, moved inside the folder, or carrying a signature from before the
 * modification time was recorded).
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

export interface PresenceEntry {
  trackId: string;
  file: File;
  /** Path to persist; differs from the stored one when the file moved. */
  relativePath: string;
  fileSignature: string;
  /** True when the bytes changed: duration, format and tags are worth rereading. */
  metadataChanged: boolean;
}

export interface PresenceUpdate {
  missingTrackIds: string[];
  /** Tracks flagged missing whose file is back. */
  relink: PresenceEntry[];
  /** Present tracks whose signature changed, or that still carry a legacy one. */
  edited: PresenceEntry[];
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
  const relink: PresenceEntry[] = [];
  const edited: PresenceEntry[] = [];

  for (const track of params.tracks) {
    if (track.sourceType !== 'file' || track.sourceFolderId !== params.folderId) {
      continue;
    }

    const storedPath = track.relativePath ? normalizeRelativePath(track.relativePath) : '';
    const match =
      (storedPath ? byPath.get(storedPath) : undefined) ??
      (track.fileSignature ? bySignature.get(track.fileSignature) : undefined);

    if (match) {
      const stored = track.fileSignature;
      const matches = stored ? fileSignaturesMatch(stored, match.fileSignature) : false;
      const entry: PresenceEntry = {
        trackId: track.id,
        file: match.file,
        relativePath: normalizeRelativePath(match.relativePath),
        fileSignature: match.fileSignature,
        // A legacy signature only proves the name and size, so the file is not
        // reread; the signature is upgraded and nothing else changes.
        metadataChanged: Boolean(stored) && !matches,
      };

      if (track.sourceMissing) {
        relink.push(entry);
      } else if (!matches || (stored ? isLegacyFileSignature(stored) : true)) {
        edited.push(entry);
      }
      continue;
    }

    if (storedPath || track.fileSignature) {
      missingTrackIds.push(track.id);
    }
  }

  return { missingTrackIds, relink, edited };
}
