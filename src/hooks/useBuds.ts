import { useCallback, useEffect, useRef, useState } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import {
  BudsFrameDecoder,
  encodeBudsFrame,
  findBudsCapabilities,
  parseNoiseUpdate077,
  parseStatus060,
  parseStatus061,
  type BudsBattery,
  type BudsCapabilities,
  type NoiseMode,
} from '../services/budsProtocol';
import {
  budsSppAvailable,
  connectBuds,
  disconnectBuds,
  ensureBudsPermission,
  hexToBytes,
  listBudsDevices,
  onBudsConnection,
  onBudsFrame,
  sendBudsBytes,
} from '../services/nativeBudsSpp';

/**
 * MANAGER_INFO (`0x88`): what a Samsung phone announces itself as. The buds
 * stay silent until they receive it, and repeating it after an extended status
 * is what the protocol notes ask a client to do.
 */
async function sendManagerInfo(sdkInt: number): Promise<void> {
  await sendBudsBytes(encodeBudsFrame({ msgId: 0x88, payload: [1, 1, sdkInt & 0x7f] }));
}

export type BudsStatus = 'idle' | 'connecting' | 'connected' | 'error';

export interface BudsState {
  /** False on anything that is not the Android shell. */
  supported: boolean;
  status: BudsStatus;
  /** Name the system reports for the connected device. */
  deviceName: string | null;
  /** Only the models the protocol table knows, matched by Bluetooth name. */
  capabilities: BudsCapabilities | null;
  battery: BudsBattery | null;
  /** Last noise mode the buds reported; the control itself is not wired yet. */
  noiseMode: NoiseMode | null;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
}

/**
 * Live earbud state: permission, socket, frame decoding and the battery the
 * buds push on their own once the socket is open.
 *
 * The native side hands over raw chunks; this hook is the only place that turns
 * them into numbers, through the same decoder the tests exercise.
 */
export function useBuds(): BudsState {
  const supported = budsSppAvailable();
  const [status, setStatus] = useState<BudsStatus>('idle');
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<BudsCapabilities | null>(null);
  const [battery, setBattery] = useState<BudsBattery | null>(null);
  const [noiseMode, setNoiseMode] = useState<NoiseMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decoderRef = useRef<BudsFrameDecoder | null>(null);
  const listenersRef = useRef<PluginListenerHandle[]>([]);
  const mountedRef = useRef(true);
  /** SDK byte for the handshake, and when it was last sent after a status. */
  const sdkRef = useRef(34);
  const managerInfoAtRef = useRef(0);

  const attachListeners = useCallback(async () => {
    if (listenersRef.current.length > 0) return;
    const frameListener = await onBudsFrame((hex) => {
      const decoder = decoderRef.current;
      if (!decoder) return;
      for (const frame of decoder.push(hexToBytes(hex))) {
        if (frame.msgId === 0x60) {
          const status060 = parseStatus060(frame.payload);
          if (status060) setBattery(status060.battery);
        } else if (frame.msgId === 0x61) {
          const status061 = parseStatus061(frame.payload);
          if (status061) setBattery(status061.battery);
          // The notes make the host answer an extended status with its manager
          // info; a burst of them must not turn into a write per frame.
          const now = Date.now();
          if (now - managerInfoAtRef.current > 5000) {
            managerInfoAtRef.current = now;
            void sendManagerInfo(sdkRef.current).catch(() => undefined);
          }
        } else if (frame.msgId === 0x77) {
          const update = parseNoiseUpdate077(frame.payload);
          if (update) {
            setNoiseMode(update.mode);
          }
        }
      }
    });
    const connectionListener = await onBudsConnection((event) => {
      if (!mountedRef.current) return;
      if (event.connected) {
        setStatus('connected');
        return;
      }
      // A socket that ends on its own is not an error the user has to act on:
      // the buds went back in the case or out of range.
      setStatus((current) => (current === 'connecting' ? 'error' : 'idle'));
      setBattery(null);
      setNoiseMode(null);
    });
    listenersRef.current = [frameListener, connectionListener];
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    decoderRef.current = new BudsFrameDecoder();
    return () => {
      mountedRef.current = false;
      for (const listener of listenersRef.current) void listener.remove();
      listenersRef.current = [];
      if (supported) void disconnectBuds().catch(() => undefined);
    };
  }, [supported]);

  const connect = useCallback(async () => {
    if (!supported) return;
    setError(null);
    setStatus('connecting');
    try {
      const granted = await ensureBudsPermission();
      if (!granted) {
        setStatus('error');
        setError('permission');
        return;
      }
      // The permission the user just granted may not be visible to the native
      // side on the very next call, so one retry settles the race.
      const devices = await listBudsDevices().catch(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return listBudsDevices();
      });
      // The buds are bonded twice: an LE entry and the dual one that carries
      // RFCOMM. Only the latter can open the socket.
      const matching = devices
        .filter((device) => findBudsCapabilities(device.name))
        .sort((a, b) => Number(a.type === 1) - Number(b.type === 1));
      if (matching.length === 0) {
        setStatus('error');
        setError('not-paired');
        return;
      }
      const target = matching[0];
      decoderRef.current?.reset();
      await attachListeners();
      const connection = await connectBuds(target.address);
      sdkRef.current = connection?.sdkInt ?? 34;
      managerInfoAtRef.current = Date.now();
      await sendManagerInfo(sdkRef.current).catch(() => undefined);
      if (!mountedRef.current) return;
      setDeviceName(target.name);
      setCapabilities(findBudsCapabilities(target.name));
      setStatus('connected');
    } catch (cause) {
      if (!mountedRef.current) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [attachListeners, supported]);

  const disconnect = useCallback(async () => {
    await disconnectBuds().catch(() => undefined);
    setStatus('idle');
    setBattery(null);
    setNoiseMode(null);
    setDeviceName(null);
  }, []);

  return {
    supported,
    status,
    deviceName,
    capabilities,
    battery,
    noiseMode,
    error,
    connect,
    disconnect,
  };
}
