export const OUTPUT_DEVICE_STORAGE_KEY = 'monolith-output-device-v1';

export interface OutputDevice {
  deviceId: string;
  /** Empty until the browser grants a permission that reveals device names. */
  label: string;
}

/**
 * Chrome exposes `setSinkId` on `AudioContext`; Firefox and Safari do not, and
 * there the graph always plays into the system default device.
 */
export function isOutputSelectionSupported(): boolean {
  return typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;
}

/** Device chosen by the user, or null for the system default. */
export function loadStoredOutputDevice(): string | null {
  try {
    const stored = localStorage.getItem(OUTPUT_DEVICE_STORAGE_KEY);
    return stored && stored.length > 0 ? stored : null;
  } catch {
    return null;
  }
}

/** Remembers the choice; the default device is stored as "no choice at all". */
export function storeOutputDevice(deviceId: string | null): void {
  try {
    if (deviceId) localStorage.setItem(OUTPUT_DEVICE_STORAGE_KEY, deviceId);
    else localStorage.removeItem(OUTPUT_DEVICE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Output devices the page can route to, in the order the browser lists them.
 * Until a permission reveals the real list, Chrome reports a single nameless
 * entry with an empty id, which cannot be routed to and is skipped here.
 */
export async function listOutputDevices(): Promise<OutputDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === 'audiooutput' && device.deviceId.length > 0)
    .map((device) => ({ deviceId: device.deviceId, label: device.label }));
}
