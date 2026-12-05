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
  /** Tells the desktop shell to hold or release its power-save blocker. */
  setPlaybackActive?: (active: boolean) => void;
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

/**
 * Desktop shell only: keeps the OS from suspending the app while audio plays.
 * Best effort — a browser or a Capacitor shell simply has no bridge to call.
 */
export function setDesktopPlaybackActive(active: boolean): void {
  if (typeof window === 'undefined') return;
  const bridge = (window as unknown as { monolithDesktop?: ElectronBridge }).monolithDesktop;
  try {
    bridge?.setPlaybackActive?.(active);
  } catch {
    // The bridge is optional: a broken one must never interrupt playback.
  }
}

/** True inside Capacitor or Electron: updates come from the store/installer. */
export function isNativeShell(): boolean {
  return isCapacitorNative() || isElectron();
}

/**
 * Leaves the app for `url`. The mobile shells intercept a main-frame navigation
 * and hand the URL to the system, which opens the browser; `window.open` cannot
 * be used there, because the Android WebView has multiple windows disabled and
 * returns null. A plain browser gets the new tab it always got.
 */
export function openExternalUrl(url: string): void {
  if (isCapacitorNative()) {
    window.location.assign(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Asks the browser to keep our storage out of automatic eviction. Best effort:
 * unsupported hosts simply resolve `false`.
 */
export interface StorageEstimate {
  usage: number;
  quota: number;
}

/**
 * Bytes used and available for this origin. Null when the browser does not
 * report it, which is what happens in older WebViews and private modes.
 */
export async function estimateStorageUsage(): Promise<StorageEstimate | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const { usage, quota } = await navigator.storage.estimate();
    if (typeof usage !== 'number' || typeof quota !== 'number' || quota <= 0) return null;
    return { usage, quota };
  } catch {
    return null;
  }
}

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
