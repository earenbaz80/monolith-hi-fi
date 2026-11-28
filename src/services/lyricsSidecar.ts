import { stripLrcTimestamps } from '../utils/audioMetadata';

/**
 * `.lrc` sidecars as part of the scan.
 *
 * Lyrics used to be read only when the audio was imported, so a sidecar that
 * appeared later, that was corrected, or that was deleted never reached the
 * library again. The functions below diff the sidecars found by a scan against
 * the tracks that point into that folder, the same way `libraryPresence.ts`
 * diffs the audio files: attach what is new, refresh what changed and clear the
 * lyrics of a track whose sidecar is gone.
 *
 * A sidecar is matched to a track by folder + file stem first (`Album/01.wav` →
 * `Album/01.lrc`), and by a unique title stem second, which is how the import
 * has always matched them.
 */

export interface LyricsSidecarFile {
  file: File;
  /** Path relative to the scanned folder, already normalized. */
  relativePath: string;
  /** `name::size::lastModified`, the same identity rule as the audio files. */
  fileSignature: string;
}

export interface SidecarTrack {
  id: string;
  title: string;
  /** Linked folder the track came from; absent for one-off imports. */
  sourceFolderId?: string;
  relativePath?: string;
  lyrics?: string;
  syncedLyrics?: string;
  /** Relative path of the `.lrc` that supplied the current lyrics. */
  lyricsSidecarPath?: string;
  /** Signature of that `.lrc` when its text was last read. */
  lyricsSidecarSignature?: string;
  lyricsSource?: 'offline' | 'online';
}

export interface LyricsSidecarCandidate {
  trackId: string;
  sidecar: LyricsSidecarFile;
  /** The stored signature does not prove these lyrics came from this version. */
  mustReadText: boolean;
}

export interface LyricsSidecarPatch {
  lyricsSidecarPath: string;
  lyricsSidecarSignature: string;
  lyrics?: string;
  syncedLyrics?: string;
  lyricsSource?: 'offline';
}

/** Same normalization the import uses to pair `Tema.mp3` with `tema.lrc`. */
export function normalizeLyricsStem(name: string): string {
  return name
    .replace(/\.[^/.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Whether a `.lrc` belongs to a track's stem.
 *
 * The import has always paired `01 tema.lrc` with `01 - Tema (Remaster).flac`,
 * so `01 tema` is contained in the track stem. The scan has to use exactly the
 * same rule: matching only identical stems meant a sidecar attached at import
 * was never refreshed when it changed, because the rescan did not recognize it.
 */
export function sidecarStemMatches(trackStem: string, sidecarStem: string): boolean {
  if (!trackStem || !sidecarStem) return false;
  if (trackStem === sidecarStem) return true;
  return trackStem.includes(sidecarStem) || sidecarStem.includes(trackStem);
}

/**
 * The single sidecar that belongs to `trackStem`, or null when none does or
 * when the rule cannot decide (two sidecars match). An identical stem always
 * wins over a contained one.
 */
export function pickSidecarByStem<T>(
  trackStem: string,
  sidecars: T[],
  stemOf: (sidecar: T) => string
): T | null {
  if (!trackStem) return null;

  const exact = sidecars.filter((sidecar) => stemOf(sidecar) === trackStem);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  const fuzzy = sidecars.filter((sidecar) =>
    sidecarStemMatches(trackStem, stemOf(sidecar))
  );
  return fuzzy.length === 1 ? fuzzy[0] : null;
}

function directoryOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function fileNameOf(path: string): string {
  return path.split('/').pop() ?? path;
}

function stemOfSidecar(path: string): string {
  return normalizeLyricsStem(fileNameOf(path));
}

function stemOfTrack(track: SidecarTrack): string {
  return normalizeLyricsStem(track.relativePath ? fileNameOf(track.relativePath) : track.title);
}

/**
 * Tracks that have a sidecar to apply. Path and signature are facts of the
 * scan; the text is only read when the stored signature cannot vouch for it.
 */
export function selectLyricsSidecarCandidates(params: {
  tracks: SidecarTrack[];
  sidecars: LyricsSidecarFile[];
  /**
   * Folder being scanned. Only its tracks (and tracks with no folder at all)
   * take part: a sidecar in this folder must never rewrite the lyrics of a
   * track that lives somewhere else, however similar the names are.
   */
  folderId: string;
}): LyricsSidecarCandidate[] {
  const bySibling = new Map<string, LyricsSidecarFile>();

  for (const sidecar of params.sidecars) {
    const stem = stemOfSidecar(sidecar.relativePath);
    if (!stem) continue;
    bySibling.set(`${directoryOf(sidecar.relativePath)}/${stem}`, sidecar);
  }

  const candidates: LyricsSidecarCandidate[] = [];
  for (const track of params.tracks) {
    if (track.sourceFolderId && track.sourceFolderId !== params.folderId) continue;

    let sidecar = track.relativePath
      ? bySibling.get(`${directoryOf(track.relativePath)}/${stemOfTrack(track)}`)
      : undefined;

    if (!sidecar) {
      // Same rule as the import: an identical stem first, then a unique
      // contained one. A track without a folder is tried against everything.
      const trackStem = stemOfTrack(track);
      const scoped = track.relativePath
        ? params.sidecars.filter(
            (item) => directoryOf(item.relativePath) === directoryOf(track.relativePath as string)
          )
        : [];
      sidecar =
        pickSidecarByStem(trackStem, scoped, (item) => stemOfSidecar(item.relativePath)) ??
        pickSidecarByStem(trackStem, params.sidecars, (item) =>
          stemOfSidecar(item.relativePath)
        ) ??
        undefined;
    }
    if (!sidecar) continue;

    candidates.push({
      trackId: track.id,
      sidecar,
      mustReadText:
        !track.lyrics && !track.syncedLyrics
          ? true
          : track.lyricsSidecarSignature !== sidecar.fileSignature,
    });
  }

  return candidates;
}

/**
 * Tracks whose lyrics came from a sidecar that the scan no longer finds. Only a
 * recorded sidecar path proves that provenance, so imported or online lyrics
 * are never wiped by a scan.
 */
export function selectLyricsSidecarRemovals(params: {
  tracks: SidecarTrack[];
  sidecars: LyricsSidecarFile[];
  /** Folder being scanned: the only one this pass can prove anything about. */
  folderId: string;
}): string[] {
  const paths = new Set(params.sidecars.map((sidecar) => sidecar.relativePath));

  const removals: string[] = [];
  for (const track of params.tracks) {
    if (track.sourceFolderId && track.sourceFolderId !== params.folderId) continue;
    if (!track.lyricsSidecarPath) continue;
    if (track.lyricsSource === 'online') continue;
    if (paths.has(track.lyricsSidecarPath)) continue;
    // The sidecar moved or was renamed: the same pairing rule the import uses
    // still finds it, so the lyrics stay and the candidate pass reattaches it.
    if (
      params.sidecars.some((sidecar) =>
        sidecarStemMatches(stemOfTrack(track), stemOfSidecar(sidecar.relativePath))
      )
    ) {
      continue;
    }
    removals.push(track.id);
  }
  return removals;
}

/**
 * Metadata patch for a candidate. A copied sidecar changes its modification
 * time without touching the text, so equal text only updates the signature.
 */
export function resolveLyricsSidecarUpdate(params: {
  track: SidecarTrack;
  sidecar: LyricsSidecarFile;
  /** Absent when the stored signature already vouched for the text. */
  rawText?: string | null;
}): { trackId: string; patch: LyricsSidecarPatch } {
  const patch: LyricsSidecarPatch = {
    lyricsSidecarPath: params.sidecar.relativePath,
    lyricsSidecarSignature: params.sidecar.fileSignature,
  };

  if (params.rawText == null) {
    return { trackId: params.track.id, patch };
  }

  const plain = stripLrcTimestamps(params.rawText);
  if (params.track.syncedLyrics === params.rawText && params.track.lyrics === plain) {
    return { trackId: params.track.id, patch };
  }

  return {
    trackId: params.track.id,
    patch: { ...patch, syncedLyrics: params.rawText, lyrics: plain, lyricsSource: 'offline' },
  };
}
