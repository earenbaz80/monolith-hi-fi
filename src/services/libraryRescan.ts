/**
 * Automatic rescan policy for the local library.
 *
 * Linked folders live in File System Access handles, whose read permission can
 * expire at any time (a reload, a browser restart, an idle tab). Every pass is
 * therefore expressed as a list of folders plus the flag that says whether the
 * browser may prompt, and reports how many folders ended up blocked so the UI
 * can ask for access instead of failing silently.
 */

/** A window that regains focus sooner than this is not worth a full rescan. */
export const FOCUS_RESCAN_MIN_INTERVAL_MS = 60_000;

export interface FocusRescanDecision {
  /** The "Scan on startup" setting also governs the focus rescan. */
  autoScan: boolean;
  /** Linked handle folders; imported-only folders cannot be rescanned. */
  folderCount: number;
  isScanning: boolean;
  /** When the last automatic pass ran (0 when it never ran). */
  lastRunAt: number;
  now: number;
  minIntervalMs?: number;
}

export function shouldRescanOnFocus(decision: FocusRescanDecision): boolean {
  if (!decision.autoScan) return false;
  if (decision.folderCount <= 0) return false;
  if (decision.isScanning) return false;
  const minIntervalMs = decision.minIntervalMs ?? FOCUS_RESCAN_MIN_INTERVAL_MS;
  return decision.now - decision.lastRunAt >= minIntervalMs;
}

export interface LibraryScanSummary {
  /** Folders that were scanned and had their permissions granted. */
  scanned: number;
  /** Folders skipped because the browser did not grant read access. */
  blocked: number;
}

/**
 * Scans folders one at a time, in order, so a folder whose handle throws does
 * not abort the ones after it and the UI keeps a single spinner.
 */
export async function scanFoldersSequentially<F>(params: {
  folders: F[];
  requestPermissionIfPrompt: boolean;
  scan: (folder: F, requestPermissionIfPrompt: boolean) => Promise<boolean>;
}): Promise<LibraryScanSummary> {
  let scanned = 0;
  let blocked = 0;

  for (const folder of params.folders) {
    let granted = false;
    try {
      granted = await params.scan(folder, params.requestPermissionIfPrompt);
    } catch {
      granted = false;
    }
    if (granted) {
      scanned += 1;
    } else {
      blocked += 1;
    }
  }

  return { scanned, blocked };
}
