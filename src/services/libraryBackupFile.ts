import {
  BACKUP_SETTING_KEYS,
  BackupSettings,
  LibraryBackup,
} from '../utils/libraryBackup';
import {
  classifyDownloadFailure,
  saveBlobInDownloads,
  type DownloadFailure,
} from './nativeDownloads';
import { isCapacitorNative } from '../utils/platform';

/**
 * The IO half of the library backup: reading and writing the preference keys
 * and handing a file to the browser. Every call is best-effort because storage
 * can be unavailable (private mode) and the download can be blocked (a WebView
 * without a download manager), and in both cases the app must keep working.
 */
export function readBackupSettings(storage: Storage = window.localStorage): BackupSettings {
  const settings: BackupSettings = {};
  for (const key of BACKUP_SETTING_KEYS) {
    try {
      const value = storage.getItem(key);
      if (value !== null) settings[key] = value;
    } catch {
      // A refused read leaves the key out instead of failing the export.
    }
  }
  return settings;
}

/** Writes the restored preferences and reports how many keys were accepted. */
export function applyBackupSettings(
  settings: BackupSettings,
  storage: Storage = window.localStorage
): number {
  let applied = 0;
  for (const key of BACKUP_SETTING_KEYS) {
    const value = settings[key];
    if (typeof value !== 'string') continue;
    try {
      storage.setItem(key, value);
      applied += 1;
    } catch {
      // Quota or private mode: the restore reports what it could write.
    }
  }
  return applied;
}

/**
 * Saves the backup as `monolith-library-YYYY-MM-DD.json` and returns its name
 * and where it landed.
 *
 * In the Android shell an `<a download>` on a blob URL does nothing — the
 * WebView has no downloader for it — so the file goes through the native
 * DownloadBridge into Downloads, and only the browser path clicks an anchor.
 * The location is what the panel shows: the native side reports it and says
 * nothing on screen itself, and a failure comes back as a kind the panel can
 * translate rather than as a sentence in one language.
 */
export type LibraryBackupExport =
  | {
      ok: true;
      fileName: string;
      /** `Download/monolith-library-….json`, or the file name in a browser. */
      location: string;
    }
  | { ok: false; reason: DownloadFailure };

export async function downloadLibraryBackup(
  backup: LibraryBackup,
  now = new Date()
): Promise<LibraryBackupExport> {
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  const fileName = `monolith-library-${stamp}.json`;
  const json = JSON.stringify(backup, null, 2);

  try {
    if (isCapacitorNative()) {
      // In the shell the anchor is a click nobody answers, so a bridge that is
      // not there is a failure to report, not a reason to fall back to it.
      const location = await saveBlobInDownloads(
        new Blob([json], { type: 'application/json' }),
        fileName
      );
      return { ok: true, fileName, location };
    }

    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return { ok: false, reason: 'unavailable' };
    }

    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Revoked on the next task: revoking in the same one cancels the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    return { ok: true, fileName, location: fileName };
  } catch (error) {
    return { ok: false, reason: classifyDownloadFailure(error) };
  }
}
