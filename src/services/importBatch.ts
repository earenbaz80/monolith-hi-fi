/**
 * Bounded work runner for the folder import.
 *
 * Reading a folder's metadata used to be a single `Promise.all` over every
 * file: hundreds of probes at once (each one an `<audio>` element holding an
 * object URL) froze the UI, and there was no way to see how far it had got or
 * to stop it. This runner keeps at most `concurrency` probes in flight, reports
 * progress after each one and stops starting new work as soon as the caller
 * says it was cancelled. Work already in flight is allowed to settle, so the
 * files it produced are not lost.
 */

/** Probes that may run at once during an import. */
export const DEFAULT_IMPORT_CONCURRENCY = 6;

export interface ImportProgress {
  /** Files already processed, including the ones that failed. */
  completed: number;
  total: number;
  /** The run stopped before finishing because it was cancelled. */
  cancelled: boolean;
}

export interface ConcurrentRunResult {
  completed: number;
  failed: number;
  cancelled: boolean;
}

export async function runWithConcurrency<Item>(params: {
  items: Item[];
  /** Defaults to `DEFAULT_IMPORT_CONCURRENCY`; values below 1 are clamped. */
  concurrency?: number;
  run: (item: Item, index: number) => Promise<void>;
  /** Polled before each new item; when true the rest of the list is skipped. */
  isCancelled?: () => boolean;
  onProgress?: (progress: ImportProgress) => void;
}): Promise<ConcurrentRunResult> {
  const total = params.items.length;
  if (total === 0) {
    return { completed: 0, failed: 0, cancelled: false };
  }

  const limit = Math.max(1, Math.floor(params.concurrency ?? DEFAULT_IMPORT_CONCURRENCY));
  let nextIndex = 0;
  let completed = 0;
  let failed = 0;
  let cancelled = false;

  const report = () => {
    params.onProgress?.({ completed, total, cancelled });
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      if (params.isCancelled?.()) {
        cancelled = true;
        return;
      }
      if (nextIndex >= total) return;
      const index = nextIndex;
      nextIndex += 1;
      try {
        await params.run(params.items[index], index);
      } catch {
        // One unreadable file must not abort the rest of the import.
        failed += 1;
      }
      completed += 1;
      report();
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, total) }, () => worker()));
  if (cancelled) report();
  return { completed, failed, cancelled };
}
