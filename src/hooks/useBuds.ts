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
import { BUDS_RECONNECT_MS, budsRetryDelay } from '../utils/budsRetry';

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
  /** `auto` is the launch attempt: it never prompts and never reports an error. */
  connect: (options?: { auto?: boolean }) => Promise<void>;
  disconnect: () => Promise<void>;
  /** True while the attempt on the socket is the one the key started. */
  manualAttempt: boolean;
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
  /** The key's attempt is on the socket: the card may keep its button disabled. */
  const [manualAttempt, setManualAttempt] = useState(false);

  const decoderRef = useRef<BudsFrameDecoder | null>(null);
  const listenersRef = useRef<PluginListenerHandle[]>([]);
  const mountedRef = useRef(true);
  /** The status the retry timers read: keying an effect on it would restart them. */
  const statusRef = useRef<BudsStatus>(status);
  statusRef.current = status;
  /**
   * The attempt holding the socket. There is only one: the retries and the card
   * share the connection, and a press that finds it busy waits for it (below).
   */
  const inflightRef = useRef<Promise<void> | null>(null);
  /** Whether the attempt on the socket is the launch one or the key's. */
  const inflightKindRef = useRef<'auto' | 'manual' | null>(null);
  /** A press that arrived while the socket was busy, so it runs right after. */
  const queuedManualRef = useRef<Promise<void> | null>(null);
  /** A key the user pressed outranks the launch attempt: no silent reconnect. */
  const autoPausedRef = useRef(false);
  /** Misses in a row: the retries back off from a minute to a quarter of an hour. */
  const retryFailuresRef = useRef(0);
  /** Wakes the retry loop early; the retry effect publishes it. */
  const wakeRef = useRef<((delay: number) => void) | null>(null);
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
      // The socket went away while the deck is open: the pair is usually back
      // in seconds, so the next attempt must not wait for the long backoff.
      wakeRef.current?.(BUDS_RECONNECT_MS);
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

  // One attempt: permission, device list, socket and handshake. `auto` is the
  // launch retry, which never prompts and never reports an error.
  const runAttempt = useCallback(
    async (auto: boolean) => {
      setError(null);
      // The launch attempt says nothing until there is something to connect to:
      // a pending socket with no buds in range is not news for the deck.
      if (!auto) setStatus('connecting');
      // Counted here, and not by the caller, because every way out of this
      // function (early returns, thrown socket, plain success) meets in finally.
      let connected = false;
      try {
        if (!auto) {
          const granted = await ensureBudsPermission();
          if (!granted) {
            setStatus('error');
            setError('permission');
            return;
          }
        }
        // `listDevices` rejects when BLUETOOTH_CONNECT is missing, so listing is
        // also the permission probe: the launch path never opens a system dialog.
        const devices = await listBudsDevices().catch(async () => {
          if (auto) return [];
          // The permission the user just granted may not be visible to the native
          // side on the very next call, so one retry settles the race.
          await new Promise((resolve) => setTimeout(resolve, 300));
          return listBudsDevices();
        });
        if (!mountedRef.current) return;
        // The buds are bonded twice: an LE entry and the dual one that carries
        // RFCOMM. Only the latter can open the socket.
        const matching = devices
          .filter((device) => findBudsCapabilities(device.name))
          .sort((a, b) => Number(a.type === 1) - Number(b.type === 1));
        if (matching.length === 0) {
          setStatus(auto ? 'idle' : 'error');
          if (!auto) setError('not-paired');
          return;
        }
        const target = matching[0];
        if (auto) setStatus('connecting');
        decoderRef.current?.reset();
        await attachListeners();
        const connection = await connectBuds(target.address);
        if (!mountedRef.current) return;
        sdkRef.current = connection?.sdkInt ?? 34;
        managerInfoAtRef.current = Date.now();
        // The socket is up: say so before the handshake write, which is a native
        // call the deck does not have to wait for to print the pair.
        setDeviceName(target.name);
        setCapabilities(findBudsCapabilities(target.name));
        setStatus('connected');
        // A press queued behind this attempt reads the ref before React renders:
        // it must see the buds are up instead of reopening the socket.
        statusRef.current = 'connected';
        connected = true;
        void sendManagerInfo(sdkRef.current).catch(() => undefined);
      } catch (cause) {
        if (!mountedRef.current) return;
        // Buds off or out of range are the normal case at launch: leave the card
        // on its connect button instead of printing an error nobody asked for.
        setStatus(auto ? 'idle' : 'error');
        if (!auto) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        retryFailuresRef.current = connected ? 0 : retryFailuresRef.current + 1;
      }
    },
    [attachListeners]
  );

  /** Puts one attempt on the socket; freeing it is what lets the next one in. */
  const startAttempt = useCallback(
    (auto: boolean): Promise<void> => {
      inflightKindRef.current = auto ? 'auto' : 'manual';
      setManualAttempt(!auto);
      const attempt = runAttempt(auto);
      inflightRef.current = attempt;
      void attempt
        .finally(() => {
          if (inflightRef.current !== attempt) return;
          inflightRef.current = null;
          inflightKindRef.current = null;
          if (!auto) setManualAttempt(false);
        })
        .catch(() => undefined);
      return attempt;
    },
    [runAttempt]
  );

  const connect = useCallback(
    async (options?: { auto?: boolean }) => {
      if (!supported) return;
      const auto = options?.auto === true;
      if (auto) {
        // The timer never stacks on a busy socket, and a key the user pressed
        // keeps it quiet (the retry effect reads `autoPausedRef` as well).
        if (autoPausedRef.current || inflightRef.current) return;
        await startAttempt(true);
        return;
      }
      // A press is a command: it resumes the retries and outranks the launch
      // attempt that may already be on the socket.
      autoPausedRef.current = false;
      // The key already has its attempt: a second press is not a second socket.
      if (inflightKindRef.current === 'manual') return;
      if (inflightRef.current) {
        // The socket takes one attempt at a time and the native handshake cannot
        // be aborted midway, so the press queues behind the launch attempt
        // instead of being dropped. `Trennen` while it waits leaves
        // `autoPausedRef` set, and the queued press gives up then.
        setStatus('connecting');
        if (!queuedManualRef.current) {
          const queued = (async () => {
            while (inflightRef.current) {
              const current = inflightRef.current;
              try {
                await current;
              } catch {
                // The attempt already reported its own failure.
              }
            }
            queuedManualRef.current = null;
            // `Trennen` while it waited, or a launch attempt that connected after
            // all: the press is already met, so it does not reopen the socket.
            if (autoPausedRef.current || statusRef.current === 'connected') return;
            await startAttempt(false);
          })();
          queuedManualRef.current = queued;
        }
        await queuedManualRef.current;
        return;
      }
      await startAttempt(false);
    },
    [startAttempt, supported]
  );

  // Paired Buds are the normal case on this phone, so the strip should carry
  // their battery without a trip to Settings. The socket is tried on launch,
  // again the moment the deck comes back from the background, and then on a
  // timer while it stays idle: buds that leave the case after launch are the
  // common case. With the buds off every miss costs a socket, so the wait
  // doubles per miss (see budsRetryDelay) instead of knocking once a minute;
  // a key the user pressed (connect or disconnect) silences all of it.
  useEffect(() => {
    if (!supported) return;
    const LAUNCH_MS = 100;
    let cancelled = false;
    let timer: number | null = null;

    // Both are declarations, not consts: they call each other, and hoisting
    // keeps that mutual reference readable.
    function schedule(delay: number) {
      if (cancelled) return;
      timer = window.setTimeout(() => {
        timer = null;
        attempt();
      }, delay);
    }

    // Every path out of an attempt schedules the next one, so the chain never
    // dies: a skipped attempt keeps the rhythm, a failed one backs off, and a
    // connected pair puts the wait back to a minute.
    function attempt() {
      if (cancelled) return;
      const skip =
        autoPausedRef.current ||
        statusRef.current !== 'idle' ||
        document.visibilityState !== 'visible';
      if (skip) {
        schedule(budsRetryDelay(retryFailuresRef.current));
        return;
      }
      void connect({ auto: true })
        .catch(() => undefined)
        .then(() => schedule(budsRetryDelay(retryFailuresRef.current)));
    }

    // Back from the background is the other moment the buds may have appeared:
    // try now instead of waiting for the next tick.
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      attempt();
    };

    // A dropped socket asks the loop for an early attempt through this ref; the
    // listener is built once, before this effect exists, hence the ref.
    wakeRef.current = (delay: number) => {
      if (cancelled) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      schedule(delay);
    };

    schedule(LAUNCH_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      wakeRef.current = null;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [connect, supported]);

  const disconnect = useCallback(async () => {
    // Explicit request: the retries stop until the user connects again, and a
    // press still waiting behind a launch attempt does not fire after this.
    autoPausedRef.current = true;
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
    manualAttempt,
  };
}
