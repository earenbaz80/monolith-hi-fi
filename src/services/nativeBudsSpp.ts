import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

/**
 * Galaxy Buds control channel on Android.
 *
 * The earbuds answer on a Classic Bluetooth RFCOMM (SPP) socket, which the
 * WebView cannot open, so a small native plugin owns the socket and this module
 * is the only place that talks to it. Frames arrive as hex chunks and are
 * decoded by `budsProtocol.ts`: the native side never interprets a byte.
 */

export interface BudsDevice {
  name: string;
  address: string;
  /** 1 = LE, 2 = Classic, 3 = dual; the RFCOMM socket needs 2 or 3. */
  type?: number;
}

interface BudsSppPlugin {
  ensurePermission(): Promise<{ granted: boolean }>;
  listDevices(): Promise<{ devices: BudsDevice[] }>;
  connect(options: { address: string; serviceUuid?: string }): Promise<{ sdkInt?: number }>;
  disconnect(): Promise<void>;
  send(options: { hex: string }): Promise<void>;
  addListener(
    eventName: 'frame',
    listener: (event: { hex: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'connection',
    listener: (event: { connected: boolean; message?: string }) => void
  ): Promise<PluginListenerHandle>;
}

const BudsSpp = registerPlugin<BudsSppPlugin>('BudsSpp');

/** True only on the shell that has the socket; the browser and desktop do not. */
export function budsSppAvailable(): boolean {
  return typeof window !== 'undefined' && Capacitor.getPlatform() === 'android';
}

export function hexToBytes(hex: string): Uint8Array {
  const length = Math.floor(hex.length / 2);
  const out = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: ArrayLike<number>): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 1) {
    out += (bytes[index] & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

/** Android 12 asks for BLUETOOTH_CONNECT at runtime; older releases do not. */
export async function ensureBudsPermission(): Promise<boolean> {
  if (!budsSppAvailable()) return false;
  try {
    const result = await BudsSpp.ensurePermission();
    return result.granted === true;
  } catch {
    return false;
  }
}

export async function listBudsDevices(): Promise<BudsDevice[]> {
  if (!budsSppAvailable()) return [];
  const { devices } = await BudsSpp.listDevices();
  return devices;
}

export function connectBuds(address: string): Promise<{ sdkInt?: number }> {
  return BudsSpp.connect({ address });
}

export function disconnectBuds(): Promise<void> {
  return BudsSpp.disconnect();
}

export function sendBudsBytes(bytes: ArrayLike<number>): Promise<void> {
  return BudsSpp.send({ hex: bytesToHex(bytes) });
}

export function onBudsFrame(listener: (hex: string) => void): Promise<PluginListenerHandle> {
  return BudsSpp.addListener('frame', (event) => listener(event.hex));
}

export function onBudsConnection(
  listener: (event: { connected: boolean; message?: string }) => void
): Promise<PluginListenerHandle> {
  return BudsSpp.addListener('connection', listener);
}
