import { coverRecordArtist } from './coverRecord';

/**
 * How the files of one album group their picture.
 *
 * `disc` means every file of the album shows and keeps the same cover, which is
 * what a compilation burned from one disc looks like. `per-artist` is the
 * cautious reading: each track artist keeps its own picture, the way the
 * library has always treated a compilation.
 */
export type AlbumCoverLayout = 'disc' | 'per-artist';

/** What one file can say about the album it belongs to. */
export interface AlbumCoverEvidence {
  artist: string;
  albumArtist?: string;
  /** Library root the file came from; files from two roots never merge. */
  root?: string;
  /** Folder that holds the file, relative to its root; `''` is the root. */
  folder?: string;
  /** Content key of the picture the file itself carries, when it was read. */
  artKey?: string;
}

/** Folder of a relative path: `"CD1/01 - song.mp3"` is `"CD1"`. */
export function folderOf(relativePath?: string): string | undefined {
  const path = (relativePath ?? '').replace(/\\/g, '/');
  const cut = path.lastIndexOf('/');
  if (cut < 0) return undefined;
  const folder = path.slice(0, cut).trim();
  return folder ? folder : undefined;
}

function segments(folder?: string): string[] {
  return (folder ?? '')
    .replace(/\\/g, '/')
    .toLowerCase()
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The folder most of the album lives in, and the files that live there. */
export interface DominantFolder {
  folder: string;
  members: AlbumCoverEvidence[];
}

/**
 * Path of a file as root plus folder, or nothing when the folder is unknown.
 *
 * The root is part of the path: the same album in two linked folders is two
 * copies, and a lone file in someone else's folder never joins the album's.
 */
function pathSegments(entry: AlbumCoverEvidence): string[] {
  const folder = segments(entry.folder);
  if (folder.length === 0) return [];
  const root = (entry.root ?? '').trim().toLowerCase();
  return [root || '-', ...folder];
}

/**
 * Folder that holds more than half of the album, as deep as that allows.
 *
 * A release split into `CD1`, `CD2` and `CD3` shares the release folder, which
 * holds all of it. A stray file that carries the album tag but sits in another
 * folder or another root (a loose copy, a wrong tag) stays out: it never
 * outvotes the rest of the album. Files whose folder is unknown take no part.
 */
export function dominantFolder(entries: AlbumCoverEvidence[]): DominantFolder | undefined {
  const withFolder = entries
    .map((entry) => ({ entry, parts: pathSegments(entry) }))
    .filter((item) => item.parts.length > 1);

  const candidates = new Map<string, { parts: string[]; members: AlbumCoverEvidence[] }>();
  for (const item of withFolder) {
    for (let depth = 2; depth <= item.parts.length; depth += 1) {
      const parts = item.parts.slice(0, depth);
      const folder = parts.slice(1).join('/');
      const bucket = candidates.get(parts.join('/')) ?? { parts, members: [] };
      bucket.members.push(item.entry);
      candidates.set(parts.join('/'), bucket);
    }
  }

  let best: DominantFolder | undefined;
  let bestDepth = 0;
  for (const bucket of candidates.values()) {
    if (bucket.members.length < 2) continue;
    if (bucket.members.length * 2 <= entries.length) continue;
    if (bucket.parts.length > bestDepth) {
      best = { folder: bucket.parts.slice(1).join('/'), members: bucket.members };
      bestDepth = bucket.parts.length;
    }
  }
  return best;
}

/** Two tracks of the same album, whatever artist each one names. */
export function isSameAlbum(a: { album: string }, b: { album: string }): boolean {
  return a.album.trim().toLowerCase() === b.album.trim().toLowerCase();
}

/**
 * Reads the files' own evidence and says how their album groups its picture.
 *
 * - One owner for the whole album: a disc, no evidence needed.
 * - Many owners (a compilation) where most files share one folder deeper than
 *   the root, and most of those carry the same embedded picture: a disc. The
 *   folder proves the files were dropped together, the picture proves they came
 *   from one master.
 * - Anything else — scattered files, two roots, one picture per artist, no
 *   folder at all — stays per artist.
 */
export function decideAlbumCoverLayout(entries: AlbumCoverEvidence[]): AlbumCoverLayout {
  if (entries.length < 2) return 'per-artist';

  const owners = new Set(entries.map((entry) => coverRecordArtist(entry)));
  if (owners.size === 1) return 'disc';

  const dominant = dominantFolder(entries);
  if (!dominant) return 'per-artist';

  const keys = dominant.members
    .map((member) => member.artKey)
    .filter((key): key is string => Boolean(key));
  // A key nobody has read is missing evidence, not a disagreement: the folder
  // stands until enough pictures were read to say otherwise.
  if (keys.length * 2 <= dominant.members.length) return 'disc';

  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  const common = Math.max(...counts.values());
  return common * 2 > dominant.members.length ? 'disc' : 'per-artist';
}

/** How many files to read for evidence: a conflict shows in the first two. */
export const ALBUM_COVER_EVIDENCE_SAMPLE = 3;
