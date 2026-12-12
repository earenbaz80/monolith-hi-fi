import type { CoverSnapshot, Track } from '../types/audio';

/** How far a cover action reaches: one row, or every file of its record. */
export type CoverScope = 'track' | 'record';

/** What a cover action did, so the panel can say it instead of guessing. */
export type CoverActionResult = 'ok' | 'no-art' | 'nothing';

type CoverFields = Pick<Track, 'localCoverKey' | 'coverUrl' | 'coverSource'>;

/**
 * What to remember about the picture a row shows right now.
 *
 * A `blob:` URL belongs to this session and dies with it, so it is never the
 * snapshot: the content key is, and the store keeps those bytes. A remote
 * address is only kept when the picture really came from the network. The
 * caller stores `{}` when the row had no picture at all, which is what makes
 * "undo" able to take a downloaded cover away again.
 */
export function snapshotCover(track: CoverFields): CoverSnapshot | undefined {
  const key = track.localCoverKey;
  const remoteUrl =
    track.coverSource === 'online' && /^https?:/i.test(track.coverUrl ?? '')
      ? track.coverUrl
      : undefined;
  if (!key && !remoteUrl) return undefined;
  return { key, remoteUrl, source: track.coverSource };
}

/**
 * The patch fields that put a snapshot back on a row. `null` is the explicit
 * "this row had no picture", which a plain `undefined` cannot say: a patch
 * leaves whatever the record already had.
 */
export function coverFieldsFor(snapshot: CoverSnapshot | undefined): {
  coverKey: string | null;
  coverRemoteUrl: string | null;
  coverSource: 'local' | 'online' | undefined;
} {
  return {
    coverKey: snapshot?.key ?? null,
    coverRemoteUrl: snapshot?.remoteUrl ?? null,
    coverSource: snapshot?.source,
  };
}
