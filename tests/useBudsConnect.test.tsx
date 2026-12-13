// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The launch retries and the key share one socket. A press that landed while
 * the automatic attempt was still handshaking used to hit the single-flight
 * guard and vanish; now it waits for the socket and runs right after, unless
 * the launch attempt connected after all. `Trennen` must still cancel that
 * waiting press and keep the retries quiet.
 */

const buds = vi.hoisted(() => ({
  pending: [] as Array<{
    resolve: (value: { sdkInt?: number }) => void;
    reject: (cause: Error) => void;
  }>,
  connect: vi.fn(),
  disconnect: vi.fn(),
  onConnection: null as ((event: { connected: boolean }) => void) | null,
}));

vi.mock('../src/services/nativeBudsSpp', () => ({
  budsSppAvailable: () => true,
  ensureBudsPermission: async () => true,
  listBudsDevices: async () => [
    { name: 'Galaxy Buds3 Pro', address: 'AA:BB:CC:DD:EE:FF', type: 3 },
    { name: 'Galaxy Buds3 Pro', address: 'AA:BB:CC:DD:EE:00', type: 1 },
  ],
  connectBuds: (address: string) => {
    buds.connect(address);
    return new Promise<{ sdkInt?: number }>((resolve, reject) => {
      buds.pending.push({ resolve, reject });
    });
  },
  disconnectBuds: async () => {
    buds.disconnect();
  },
  sendBudsBytes: async () => undefined,
  hexToBytes: () => new Uint8Array(),
  onBudsFrame: async () => ({ remove: async () => undefined }),
  onBudsConnection: async (callback: (event: { connected: boolean }) => void) => {
    buds.onConnection = callback;
    return { remove: async () => undefined };
  },
}));

import { useBuds } from '../src/hooks/useBuds';

/** Lets the attempt walk through its awaits (permission, list, listeners, socket). */
async function drain() {
  await act(async () => {
    for (let tick = 0; tick < 25; tick += 1) await Promise.resolve();
  });
}

async function startLaunchAttempt() {
  const rendered = renderHook(() => useBuds());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(900);
  });
  await drain();
  return rendered;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
  buds.pending.length = 0;
  buds.onConnection = null;
  buds.connect.mockClear();
  buds.disconnect.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useBuds: the key outranks the launch attempt', () => {
  it('connects as soon as the failed automatic attempt frees the socket', async () => {
    const { result } = await startLaunchAttempt();
    expect(buds.connect).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('connecting');
    expect(result.current.manualAttempt).toBe(false);

    let press: Promise<void> | undefined;
    act(() => {
      press = result.current.connect();
    });
    // The press did not become a second socket while the launch one was busy.
    expect(buds.connect).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('connecting');

    await act(async () => {
      buds.pending[0].reject(new Error('no buds'));
    });
    await drain();
    // The launch attempt gave up and the press took the socket.
    expect(buds.connect).toHaveBeenCalledTimes(2);
    expect(result.current.manualAttempt).toBe(true);
    expect(result.current.status).toBe('connecting');

    await act(async () => {
      buds.pending[1].resolve({ sdkInt: 34 });
    });
    await drain();
    expect(result.current.status).toBe('connected');
    expect(result.current.manualAttempt).toBe(false);
    await act(async () => {
      await press;
    });
  });

  it('does not reopen the socket when the launch attempt connected after all', async () => {
    const { result } = await startLaunchAttempt();
    let press: Promise<void> | undefined;
    act(() => {
      press = result.current.connect();
    });

    await act(async () => {
      buds.pending[0].resolve({ sdkInt: 34 });
    });
    await drain();
    expect(buds.connect).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('connected');
    expect(result.current.manualAttempt).toBe(false);
    await act(async () => {
      await press;
    });
  });

  it('Trennen cancels the waiting press and keeps the retries off', async () => {
    const { result } = await startLaunchAttempt();
    expect(buds.connect).toHaveBeenCalledTimes(1);

    act(() => {
      void result.current.connect();
    });
    await act(async () => {
      await result.current.disconnect();
    });
    expect(buds.disconnect).toHaveBeenCalledTimes(1);

    await act(async () => {
      buds.pending[0].reject(new Error('closed'));
    });
    await drain();
    expect(buds.connect).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('idle');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    });
    expect(buds.connect).toHaveBeenCalledTimes(1);
  });

  it('tries again four seconds after the socket drops, not on the long tick', async () => {
    const { result } = await startLaunchAttempt();
    await act(async () => {
      buds.pending[0].resolve({ sdkInt: 34 });
    });
    await drain();
    expect(result.current.status).toBe('connected');

    await act(async () => {
      buds.onConnection?.({ connected: false });
    });
    await drain();
    expect(result.current.status).toBe('idle');
    expect(buds.connect).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    await drain();
    expect(buds.connect).toHaveBeenCalledTimes(2);
  });

  it('shows the pair as soon as the socket is up', async () => {
    const { result } = await startLaunchAttempt();
    await act(async () => {
      buds.pending[0].resolve({ sdkInt: 34 });
    });
    await drain();
    expect(result.current.status).toBe('connected');
    expect(result.current.deviceName).toBe('Galaxy Buds3 Pro');
    expect(result.current.capabilities).not.toBeNull();
  });
});
