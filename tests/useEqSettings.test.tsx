// @vitest-environment happy-dom
import { StrictMode } from 'react';
import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HiFiAudioEngine } from '../src/audio/hifiEngine';
import type { EqSettings } from '../src/hooks/useEqSettings';
import { useEqSettings } from '../src/hooks/useEqSettings';

interface FakeEngine {
  setEqGains: ReturnType<typeof vi.fn>;
  setPureDirect: ReturnType<typeof vi.fn>;
  setAnalogWarmth: ReturnType<typeof vi.fn>;
}

function createFakeEngine(): FakeEngine {
  return {
    setEqGains: vi.fn(),
    setPureDirect: vi.fn(),
    setAnalogWarmth: vi.fn(),
  };
}

/** StrictMode double-invokes renders and state updaters in development. */
function StrictWrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

describe('useEqSettings under StrictMode', () => {
  let engine: FakeEngine | null;
  // Stable identity, so the hook's callbacks are not rebuilt between asserts.
  const getEngine = () => engine as unknown as HiFiAudioEngine | null;

  function mountEq(): { current: EqSettings } {
    const { result } = renderHook(() => useEqSettings(getEngine), { wrapper: StrictWrapper });
    return result;
  }

  beforeEach(() => {
    // The hook restores its snapshot from storage, so every case starts from a
    // clean one instead of inheriting the previous test's curve.
    localStorage.clear();
    engine = createFakeEngine();
  });

  afterEach(() => {
    cleanup();
  });

  it('calls the engine once per toggle, not once per rendered updater', () => {
    const result = mountEq();

    act(() => {
      result.current.togglePureDirect();
    });

    expect(engine!.setPureDirect).toHaveBeenCalledTimes(1);
    expect(engine!.setPureDirect).toHaveBeenCalledWith(true);
    expect(result.current.pureDirect).toBe(true);
  });

  it('reads the latest value when two toggles happen in the same tick', () => {
    const result = mountEq();

    act(() => {
      result.current.togglePureDirect();
      result.current.togglePureDirect();
    });

    // A stale closure would send `true` twice and leave the EQ bypassed.
    expect(engine!.setPureDirect.mock.calls).toEqual([[true], [false]]);
    expect(result.current.pureDirect).toBe(false);
  });

  it('calls the engine once per band change', () => {
    const result = mountEq();

    act(() => {
      result.current.changeEqBand(2, 6);
    });

    expect(engine!.setEqGains).toHaveBeenCalledTimes(1);
    const gains = engine!.setEqGains.mock.calls[0][0] as number[];
    expect(gains[2]).toBe(6);
    expect(result.current.eqGains[2]).toBe(6);
    expect(result.current.activePresetId).toBe('custom');
  });

  it('builds each band change on top of the previous one in the same tick', () => {
    const result = mountEq();

    act(() => {
      result.current.changeEqBand(0, 3);
      result.current.changeEqBand(1, -4);
    });

    expect(engine!.setEqGains).toHaveBeenCalledTimes(2);
    const lastSent = engine!.setEqGains.mock.calls[1][0] as number[];
    expect(lastSent[0]).toBe(3);
    expect(lastSent[1]).toBe(-4);
    expect(result.current.eqGains.slice(0, 2)).toEqual([3, -4]);
  });

  it('ignores an unknown preset without touching state or the engine', () => {
    const result = mountEq();
    const gainsBefore = result.current.eqGains;

    act(() => {
      result.current.selectEqPreset('does-not-exist');
    });

    expect(engine!.setEqGains).not.toHaveBeenCalled();
    expect(engine!.setPureDirect).not.toHaveBeenCalled();
    expect(result.current.eqGains).toBe(gainsBefore);
    expect(result.current.activePresetId).toBe('hifi');
  });

  it('keeps state as the source of truth when the engine does not exist yet', () => {
    engine = null;
    const result = mountEq();

    act(() => {
      result.current.togglePureDirect();
    });
    expect(result.current.pureDirect).toBe(true);

    // The player creates the engine lazily; the next gesture must send the
    // value derived from state, not a stale default.
    engine = createFakeEngine();
    act(() => {
      result.current.togglePureDirect();
    });

    expect(engine.setPureDirect).toHaveBeenCalledTimes(1);
    expect(engine.setPureDirect).toHaveBeenCalledWith(false);
    expect(result.current.pureDirect).toBe(false);
  });

  it('writes the snapshot so a reload restores it', () => {
    const result = mountEq();

    act(() => {
      result.current.togglePureDirect();
    });

    const stored = JSON.parse(localStorage.getItem('monolith-eq-v1') ?? '{}');
    expect(stored.pureDirect).toBe(true);
    expect(stored.eqGains).toHaveLength(10);
    expect(stored.activePresetId).toBe('hifi');
  });

  it('restores a saved snapshot on mount and rejects a mismatched band layout', () => {
    const savedGains = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    localStorage.setItem(
      'monolith-eq-v1',
      JSON.stringify({
        eqGains: savedGains,
        activePresetId: 'custom',
        pureDirect: true,
        analogWarmth: false,
      })
    );

    const restored = mountEq();
    expect(restored.current.eqGains).toEqual(savedGains);
    expect(restored.current.activePresetId).toBe('custom');
    expect(restored.current.pureDirect).toBe(true);

    cleanup();
    // A curve from an older band layout must not reach the engine.
    localStorage.setItem(
      'monolith-eq-v1',
      JSON.stringify({ eqGains: [1, 2], activePresetId: 'flat', pureDirect: true })
    );

    const fallback = mountEq();
    expect(fallback.current.eqGains).toHaveLength(10);
    expect(fallback.current.activePresetId).toBe('hifi');
    expect(fallback.current.pureDirect).toBe(false);
  });
});
