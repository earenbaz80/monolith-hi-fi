import { parseFileSignature } from './fileSignature';

/**
 * Relocating a linked folder that changed path.
 *
 * Tracks remember the folder record they came from, so when a folder is picked
 * again under a new name (a moved or renamed parent) it becomes a new record and
 * every track of the old one stays `sourceMissing` forever. Files are matched by
 * name and size rather than by modification time, because a folder that was
 * copied or moved usually keeps the bytes but not the timestamp. Track ids are
 * never rewritten, which is what keeps playlists and recent history working:
 * they point at ids, not at paths.
 */

export interface RelocationFile {
  file: File;
  relativePath: string;
  fileSignature: string;
}

export interface RelocatableTrack {
  id: string;
  sourceType: string;
  sourceFolderId?: string;
  relativePath?: string;
  fileSignature?: string;
  sourceMissing?: boolean;
}

export interface RelocationEntry {
  trackId: string;
  file: File;
  /** Folder record the track now belongs to. */
  folderId: string;
  relativePath: string;
  fileSignature: string;
}

function nameSizeKey(name: string, size: number): string {
  return `${name.toLowerCase()}::${size}`;
}

/**
 * Pairs missing tracks with the files of a freshly linked folder.
 *
 * An exact signature wins; otherwise a unique name + size match is accepted.
 * Two files with the same name and size cannot decide for a track on their own,
 * so that track is left missing instead of being attached to the wrong audio.
 */
export function selectFolderRelocations(params: {
  tracks: RelocatableTrack[];
  files: RelocationFile[];
  folderId: string;
}): RelocationEntry[] {
  const candidates = params.tracks.filter(
    (track) =>
      track.sourceType === 'file' &&
      Boolean(track.sourceMissing) &&
      track.sourceFolderId !== params.folderId &&
      Boolean(track.fileSignature)
  );
  if (candidates.length === 0 || params.files.length === 0) return [];

  const bySignature = new Map<string, RelocationFile>();
  const byNameSize = new Map<string, RelocationFile[]>();
  for (const entry of params.files) {
    bySignature.set(entry.fileSignature, entry);
    const key = nameSizeKey(entry.file.name, entry.file.size);
    const list = byNameSize.get(key);
    if (list) {
      list.push(entry);
    } else {
      byNameSize.set(key, [entry]);
    }
  }

  const used = new Set<RelocationFile>();
  const claimed = new Map<string, RelocationFile>();

  // Exact signature first: the file was not even copied.
  for (const track of candidates) {
    const match = bySignature.get(track.fileSignature as string);
    if (match && !used.has(match)) {
      used.add(match);
      claimed.set(track.id, match);
    }
  }

  // Then name + size: the signature differs only in the modification time.
  for (const track of candidates) {
    if (claimed.has(track.id)) continue;
    const parts = parseFileSignature(track.fileSignature as string);
    if (!parts) continue;
    const options = (byNameSize.get(nameSizeKey(parts.name, parts.size)) ?? []).filter(
      (entry) => !used.has(entry)
    );
    if (options.length !== 1) continue;
    used.add(options[0]);
    claimed.set(track.id, options[0]);
  }

  const relocations: RelocationEntry[] = [];
  for (const track of candidates) {
    const match = claimed.get(track.id);
    if (!match) continue;
    relocations.push({
      trackId: track.id,
      file: match.file,
      folderId: params.folderId,
      relativePath: match.relativePath,
      fileSignature: match.fileSignature,
    });
  }
  return relocations;
}

/**
 * Rewrites folder and path on the relocated tracks and clears `sourceMissing`.
 * Ids, titles, lyrics and lists are untouched.
 */
export function applyRelocations<T extends RelocatableTrack>(
  tracks: T[],
  relocations: RelocationEntry[]
): T[] {
  if (relocations.length === 0) return tracks;
  const byId = new Map(relocations.map((entry) => [entry.trackId, entry]));

  return tracks.map((track) => {
    const relocation = byId.get(track.id);
    if (!relocation) return track;
    return {
      ...track,
      sourceFolderId: relocation.folderId,
      relativePath: relocation.relativePath,
      fileSignature: relocation.fileSignature,
      sourceMissing: false,
    };
  });
}
