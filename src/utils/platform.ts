/**
 * Runtime detection for the native shells that wrap this web app.
 *
 * The same bundle runs in a browser, in Capacitor (Android/iOS) and in the
 * Electron desktop shell, so a few behaviours (update checks, storage
 * persistence) need to know which host they are running on.
 */

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

interface ElectronBridge {
  isDesktop?: boolean;
}

function getCapacitor(): CapacitorGlobal | undefined {
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isCapacitorNative(): boolean {
  const capacitor = getCapacitor();
  if (!capacitor) return false;
  if (typeof capacitor.isNativePlatform === 'function') {
    return capacitor.isNativePlatform();
  }
  const platform = capacitor.getPlatform?.();
  return platform === 'android' || platform === 'ios';
}

export function isElectron(): boolean {
  if (typeof navigator === 'undefined') return false;
  const bridge = (window as unknown as { monolithDesktop?: ElectronBridge }).monolithDesktop;
  if (bridge?.isDesktop) return true;
  return navigator.userAgent.includes('Electron');
}

/** True inside Capacitor or Electron: updates come from the store/installer. */
export function isNativeShell(): boolean {
  return isCapacitorNative() || isElectron();
}

/**
 * Asks the browser to keep our storage out of automatic eviction. Best effort:
 * unsupported hosts simply resolve `false`.
 */
export async function requestPersistentStorage(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return;
  try {
    if (!(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    // Best effort: a denied request just means the browser may evict storage.
  }
}
