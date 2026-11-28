import {
  fileContentChanged,
  fileSignaturesMatch,
  isLegacyFileSignature,
  nameSizeKey,
  parseFileSignature,
} from './fileSignature';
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
 *
 * A move done by copying and deleting the original keeps the bytes but not the
 * modification time, so the signature no longer matches. Those files are paired
 * again by name and size, the same rule the folder relocation uses.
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
  /** True when the track now points at another path: the file moved. */
  pathChanged: boolean;
}

export interface PresenceUpdate {
  missingTrackIds: string[];
  /** Tracks flagged missing whose file is back. */
  relink: PresenceEntry[];
  /** Present tracks whose signature changed, or that still carry a legacy one. */
  edited: PresenceEntry[];
}

/**
 * Above this many files whose bytes changed in one pass, rereading their
 * metadata is no longer a background detail: it replaces object URLs and can
 * interrupt playback, so the library asks first.
 */
export const BULK_METADATA_REFRESH_THRESHOLD = 10;

export interface PresenceRefreshPlan {
  /** Entries applied immediately: path and signature updates, few real edits. */
  apply: PresenceEntry[];
  /** Real edits held back until the user confirms the bulk reread. */
  pending: PresenceEntry[];
}

/**
 * Splits a scan's edited entries into what is safe to apply silently and what
 * needs confirmation. Signature-only entries always go through: they are a map
 * write and keep the library from reporting the same file on every scan.
 */
export function planPresenceRefresh(
  entries: PresenceEntry[],
  options: { threshold?: number } = {}
): PresenceRefreshPlan {
  const threshold = options.threshold ?? BULK_METADATA_REFRESH_THRESHOLD;
  const changed = entries.filter((entry) => entry.metadataChanged);
  if (changed.length <= threshold) {
    return { apply: entries, pending: [] };
  }
  return {
    apply: entries.filter((entry) => !entry.metadataChanged),
    pending: changed,
  };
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
  const unmatched: PresenceTrack[] = [];
  // One file, one track: a scan must never hand the same audio to two rows.
  const claimed = new Set<ScannedFileEntry>();

  const pathOf = (track: PresenceTrack): string =>
    track.relativePath ? normalizeRelativePath(track.relativePath) : '';

  const describe = (
    track: PresenceTrack,
    match: ScannedFileEntry,
    pathChanged: boolean
  ): PresenceEntry => ({
    trackId: track.id,
    file: match.file,
    relativePath: normalizeRelativePath(match.relativePath),
    fileSignature: match.fileSignature,
    // Only a different name or size proves the bytes changed. A new
    // modification time alone is what a copy leaves behind, and a legacy
    // signature only proves the name and size: neither rereads the file,
    // they just upgrade what is stored.
    metadataChanged: fileContentChanged(track.fileSignature, match.fileSignature),
    pathChanged,
  });

  const collect = (track: PresenceTrack, entry: PresenceEntry) => {
    const stored = track.fileSignature;
    if (track.sourceMissing) {
      relink.push(entry);
      return;
    }
    if (!fileSignaturesMatch(stored, entry.fileSignature) || (stored ? isLegacyFileSignature(stored) : true)) {
      edited.push(entry);
    }
  };

  for (const track of params.tracks) {
    if (track.sourceType !== 'file' || track.sourceFolderId !== params.folderId) {
      continue;
    }

    const storedPath = pathOf(track);
    const match =
      (storedPath ? byPath.get(storedPath) : undefined) ??
      (track.fileSignature ? bySignature.get(track.fileSignature) : undefined);

    if (!match) {
      unmatched.push(track);
      continue;
    }

    claimed.add(match);
    collect(track, describe(track, match, normalizeRelativePath(match.relativePath) !== storedPath));
  }

  if (unmatched.length > 0) {
    // Name + size for what the exact signature missed: a file moved by copying
    // and deleting keeps its bytes but not its modification time.
    const byNameSize = new Map<string, ScannedFileEntry[]>();
    for (const entry of params.files) {
      if (claimed.has(entry)) continue;
      const key = nameSizeKey(entry.file.name, entry.file.size);
      const list = byNameSize.get(key);
      if (list) {
        list.push(entry);
      } else {
        byNameSize.set(key, [entry]);
      }
    }

    for (const track of unmatched) {
      const parts = track.fileSignature ? parseFileSignature(track.fileSignature) : null;
      // Two files with the same name and size cannot decide for a track on
      // their own, so it is left missing instead of attached to the wrong audio.
      const options = parts
        ? (byNameSize.get(nameSizeKey(parts.name, parts.size)) ?? []).filter(
            (entry) => !claimed.has(entry)
          )
        : [];

      if (options.length === 1) {
        claimed.add(options[0]);
        collect(track, describe(track, options[0], true));
        continue;
      }

      if (pathOf(track) || track.fileSignature) {
        missingTrackIds.push(track.id);
      }
    }
  }

  return { missingTrackIds, relink, edited };
}
