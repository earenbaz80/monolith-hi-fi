import type { Track } from '../types/audio';

/**
 * LRCLIB is a free service that asks clients to stay under one request per
 * second. Importing a folder can queue hundreds of tracks, so every lookup goes
 * through this queue: one at a time, with a pause between requests, instead of a
 * burst that gets the client throttled or blocked.
 */
export const LRCLIB_MIN_INTERVAL_MS = 1100;

export interface LyricsPrefetchQueueOptions {
  /** Looks a track up and reports whether it ended up with lyrics. */
  lookup: (track: Track) => Promise<boolean>;
  /** Waits between requests; injectable so tests do not sleep. */
  wait?: (ms: number) => Promise<void>;
  minIntervalMs?: number;
  onSettled?: (track: Track, found: boolean) => void;
}

export interface LyricsPrefetchQueue {
  /** Adds tracks that are not queued yet; returns how many were added. */
  enqueue: (tracks: Track | Track[]) => number;
  /** Resolves when nothing is left to look up. */
  drain: () => Promise<void>;
  /** Drops the pending tracks; the lookup already in flight finishes. */
  clear: () => void;
  pending: () => number;
}

function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createLyricsPrefetchQueue({
  lookup,
  wait = defaultWait,
  minIntervalMs = LRCLIB_MIN_INTERVAL_MS,
  onSettled,
}: LyricsPrefetchQueueOptions): LyricsPrefetchQueue {
  const queue: Track[] = [];
  // Pending and in-flight ids are tracked apart: the track being looked up has
  // already left the queue but must still not be enqueued a second time.
  const queuedIds = new Set<string>();
  const activeIds = new Set<string>();
  let running: Promise<void> | null = null;

  const pump = (): Promise<void> => {
    if (running) return running;
    running = (async () => {
      try {
        while (queue.length > 0) {
          const track = queue.shift() as Track;
          queuedIds.delete(track.id);
          activeIds.add(track.id);
          let found = false;
          try {
            found = await lookup(track);
          } catch {
            // A single failing lookup must not stop the rest of the import.
            found = false;
          } finally {
            activeIds.delete(track.id);
          }
          onSettled?.(track, found);
          // Pace only when another request follows: the last one does not make
          // the caller wait for a pause nobody uses.
          if (queue.length > 0) await wait(minIntervalMs);
        }
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    enqueue(tracks) {
      const list = Array.isArray(tracks) ? tracks : [tracks];
      let added = 0;
      for (const track of list) {
        if (queuedIds.has(track.id) || activeIds.has(track.id)) continue;
        queuedIds.add(track.id);
        queue.push(track);
        added += 1;
      }
      if (added > 0) void pump();
      return added;
    },
    drain() {
      if (running) return running;
      if (queue.length === 0) return Promise.resolve();
      return pump();
    },
    clear() {
      queue.length = 0;
      queuedIds.clear();
    },
    pending() {
      return queue.length;
    },
  };
}
