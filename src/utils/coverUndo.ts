import type { CoverSnapshot, Track } from '../types/audio';

/** How far a cover action reaches: one row, or every file of its record. */
export type CoverScope = 'track' | 'record';

/** What a cover action did, so the panel can say it instead of guessing. */
export type CoverActionResult = 'ok' | 'no-art' | 'nothing';

type CoverFields = Pick<Track, 'localCoverKey' | 'coverUrl' | 'coverSource' | 'artKey'>;

/**
 * What to remember about the picture a row shows right now.
 *
 * A `blob:` URL belongs to this session and dies with it, so it is never the
 * snapshot: the content key is, and the store keeps those bytes. A remote
 * address is only kept when the picture really came from the network. The
 * caller stores `{}` when the row had no picture at all, which is what makes
 * "undo" able to take a downloaded cover away again.
 *
 * A key that names the file's own picture is not the picture on screen while
 * the row shows a download: the download's bytes were never stored, the key
 * still points at the art inside the file, and an undo built on it would bring
 * back that art instead of the download.
 */
export function snapshotCover(track: CoverFields): CoverSnapshot | undefined {
  const remoteUrl =
    track.coverSource === 'online' && /^https?:/i.test(track.coverUrl ?? '')
      ? track.coverUrl
      : undefined;
  const namesTheFile =
    track.coverSource === 'online' &&
    Boolean(track.localCoverKey) &&
    track.localCoverKey === track.artKey;
  const key = namesTheFile ? undefined : track.localCoverKey;
  if (!key && !remoteUrl) return undefined;
  return { key, remoteUrl, source: track.coverSource };
}

/** What the row shows after an undo, and the fields its record takes. */
export interface CoverUndoResult {
  /** Where the picture on screen comes from: stored bytes, an address, or nothing. */
  art: 'bytes' | 'remote' | 'none';
  remoteUrl?: string;
  coverSource?: 'local' | 'online';
  localCoverKey?: string;
  fields: {
    coverKey: string | null;
    coverRemoteUrl: string | null;
    coverSource?: 'local' | 'online';
    coverOrigin: 'user';
    coverUndo: CoverSnapshot;
  };
}

/**
 * The way back to the picture a row showed before its last change.
 *
 * `hasBytes` says whether the store still keeps the snapshot's picture. When it
 * does, the row shows those bytes; when it does not and the snapshot kept an
 * address, the row shows the address; otherwise the row goes back to having no
 * picture. `{}` covers the last case, which a plain `undefined` cannot say: a
 * patch leaves whatever the record already had.
 *
 * A download is never the picture inside the file, so a snapshot that claims a
 * download but names the file's own art can only come back from its address.
 * Rows repaired before this was understood are stored exactly like that, and
 * their undo used to put the file's art back, which looked like nothing had
 * happened.
 *
 * The record is always marked as the listener's choice: an undo is a decision,
 * and the automatic repair pass must not replace it on the next start.
 */
export function coverUndoResult(
  track: CoverFields & Pick<Track, 'coverUndo'>,
  hasBytes: boolean
): CoverUndoResult | undefined {
  const undo = track.coverUndo;
  if (!undo) return undefined;
  const namesTheFile =
    undo.source === 'online' && Boolean(undo.key) && undo.key === track.artKey;
  const fromBytes = hasBytes && Boolean(undo.key) && !namesTheFile;
  const art: CoverUndoResult['art'] = fromBytes ? 'bytes' : undo.remoteUrl ? 'remote' : 'none';
  const coverSource = art === 'none' ? undefined : undo.source;
  return {
    art,
    remoteUrl: undo.remoteUrl,
    coverSource,
    localCoverKey: art === 'bytes' ? undo.key : undefined,
    fields: {
      coverKey: art === 'bytes' ? (undo.key ?? null) : null,
      coverRemoteUrl: undo.remoteUrl ?? null,
      coverSource,
      coverOrigin: 'user',
      coverUndo: snapshotCover(track) ?? {},
    },
  };
}
