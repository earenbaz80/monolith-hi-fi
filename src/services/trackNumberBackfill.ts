import type { Track } from '../types/audio';
import { runWithConcurrency, yieldToBackground } from './importBatch';

/**
 * Backfill of the disc number for rows imported before the tags' `TRCK` was
 * kept.
 *
 * Those rows already carry `tagStatus: 1`, so no rescan reads them again and the
 * album sheet keeps numbering them by position. The pass reads one bounded SAF
 * head per row (the same read the scan does, not a copy of the audio), takes the
 * number out of the tag and writes it in batches, one transaction per batch.
 *
 * It only touches `trackNo`: art, lyrics, play counts and the file signature are
 * left as they are, a file whose tags carry no `TRCK` is not written at all, and
 * a row that already has a number is skipped, so a second run is free.
 */
export type TrackNumberRead =
  | { kind: 'number'; value: number }
  | { kind: 'none' }
  | { kind: 'unreadable' };

export interface TrackNumberBackfillResult {
  /** Rows read: the ones that had no number. */
  scanned: number;
  /** Rows whose number came from the tags and was written. */
  updated: number;
  /** Rows whose file was read and carried no `TRCK`. */
  none: number;
  /** Rows whose head could not be read (gone, refused, unparsable). */
  unreadable: number;
  /** Batches IndexedDB refused; the pass stops on the first one. */
  failedWrites: number;
}

export interface TrackNumberBackfillOutcome {
  result: TrackNumberBackfillResult;
  /** The caller cancelled it, or a write failed and the rest was not attempted. */
  cancelled: boolean;
}

/**
 * Heads read at once. The scan runs twelve; this pass touches every row of a
 * library that can be six figures long, so it stays lower: the SAF bridge is one
 * native channel and the WebView has a single thread for the parsing.
 */
export const TRACK_NUMBER_BACKFILL_CONCURRENCY = 6;

/** Rows per transaction, ten times the scan's patch size for the same reason. */
export const TRACK_NUMBER_BACKFILL_BATCH = 500;

export async function backfillTrackNumbers(params: {
  tracks: readonly Track[];
  /**
   * Reads one row's tags. `none` means the file was read and its tags carry no
   * number; `unreadable` means the head never arrived. Throwing is treated as
   * `unreadable`, so one bad file cannot stop the pass.
   */
  readTrackNo: (track: Track) => Promise<TrackNumberRead>;
  /** Writes one batch; false means the store refused it. */
  writeBatch: (updates: readonly { id: string; patch: { trackNo: number } }[]) => Promise<boolean>;
  concurrency?: number;
  batchSize?: number;
  onProgress?: (done: number, total: number) => void;
  isCancelled?: () => boolean;
}): Promise<TrackNumberBackfillOutcome> {
  const pending = params.tracks.filter((track) => !track.trackNo);
  const total = pending.length;
  const batchSize = Math.max(1, Math.floor(params.batchSize ?? TRACK_NUMBER_BACKFILL_BATCH));

  const result: TrackNumberBackfillResult = {
    scanned: 0,
    updated: 0,
    none: 0,
    unreadable: 0,
    failedWrites: 0,
  };

  let batch: { id: string; patch: { trackNo: number } }[] = [];
  let writeFailed = false;

  const flush = async (): Promise<void> => {
    if (batch.length === 0) return;
    const updates = batch;
    batch = [];
    if (!(await params.writeBatch(updates))) {
      result.failedWrites += 1;
      writeFailed = true;
      return;
    }
    result.updated += updates.length;
  };

  const run = await runWithConcurrency<Track>({
    items: pending,
    concurrency: params.concurrency ?? TRACK_NUMBER_BACKFILL_CONCURRENCY,
    isCancelled: () => writeFailed || Boolean(params.isCancelled?.()),
    run: async (track) => {
      // A pass over a whole library is thousands of awaits in a row: without
      // this the thread never hands back and input waits for the end of it.
      await yieldToBackground();
      let read: TrackNumberRead;
      try {
        read = await params.readTrackNo(track);
      } catch {
        read = { kind: 'unreadable' };
      }
      result.scanned += 1;
      if (read.kind === 'unreadable') {
        result.unreadable += 1;
        return;
      }
      if (read.kind === 'none') {
        result.none += 1;
        return;
      }
      batch.push({ id: track.id, patch: { trackNo: read.value } });
      if (batch.length >= batchSize) await flush();
    },
    onProgress: params.onProgress
      ? (progress) => params.onProgress?.(progress.completed, total)
      : undefined,
  });

  // Whatever was read before the stop is still worth keeping: a cancelled pass
  // resumes without reading those rows again.
  await flush();

  return { result, cancelled: run.cancelled || writeFailed };
}
