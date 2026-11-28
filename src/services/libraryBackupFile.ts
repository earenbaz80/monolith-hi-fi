import {
  BACKUP_SETTING_KEYS,
  BackupSettings,
  LibraryBackup,
} from '../utils/libraryBackup';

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

/** Downloads the backup as `monolith-library-YYYY-MM-DD.json`. */
export function downloadLibraryBackup(backup: LibraryBackup, now = new Date()): string | null {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return null;

  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  const fileName = `monolith-library-${stamp}.json`;

  try {
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Revoked on the next task: revoking in the same one cancels the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    return fileName;
  } catch {
    return null;
  }
}
