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
}): LyricsSidecarCandidate[] {
  const bySibling = new Map<string, LyricsSidecarFile>();
  const byStem = new Map<string, LyricsSidecarFile[]>();

  for (const sidecar of params.sidecars) {
    const stem = stemOfSidecar(sidecar.relativePath);
    if (!stem) continue;
    bySibling.set(`${directoryOf(sidecar.relativePath)}/${stem}`, sidecar);
    const list = byStem.get(stem);
    if (list) {
      list.push(sidecar);
    } else {
      byStem.set(stem, [sidecar]);
    }
  }

  const candidates: LyricsSidecarCandidate[] = [];
  for (const track of params.tracks) {
    let sidecar = track.relativePath
      ? bySibling.get(`${directoryOf(track.relativePath)}/${stemOfTrack(track)}`)
      : undefined;

    if (!sidecar) {
      // Only an unambiguous title match is trusted: two `01.lrc` files in
      // different albums cannot decide for a track on their own.
      const sameStem = byStem.get(stemOfTrack(track));
      if (sameStem && sameStem.length === 1) sidecar = sameStem[0];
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
}): string[] {
  const paths = new Set(params.sidecars.map((sidecar) => sidecar.relativePath));
  const stems = new Set(
    params.sidecars.map((sidecar) => stemOfSidecar(sidecar.relativePath)).filter(Boolean)
  );

  const removals: string[] = [];
  for (const track of params.tracks) {
    if (!track.lyricsSidecarPath) continue;
    if (track.lyricsSource === 'online') continue;
    if (paths.has(track.lyricsSidecarPath)) continue;
    // The sidecar moved (or was renamed): the same text is still there, so the
    // candidate pass reattaches it instead of dropping the lyrics.
    if (stems.has(stemOfTrack(track))) continue;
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
