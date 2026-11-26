// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { loadInitialGainMode, loadInitialVolume } from '../src/hooks/usePlaybackQueue';

describe('restored playback settings', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('starts at the default volume when nothing was stored', () => {
    expect(loadInitialVolume()).toBe(0.75);
  });

  it('restores the stored volume', () => {
    localStorage.setItem('monolith-volume-v1', '0.42');
    expect(loadInitialVolume()).toBeCloseTo(0.42);
  });

  it('keeps a stored silence instead of treating it as missing', () => {
    localStorage.setItem('monolith-volume-v1', '0');
    expect(loadInitialVolume()).toBe(0);
  });

  it('ignores out of range or corrupt volumes', () => {
    localStorage.setItem('monolith-volume-v1', '3');
    expect(loadInitialVolume()).toBe(0.75);
    localStorage.setItem('monolith-volume-v1', 'ruido');
    expect(loadInitialVolume()).toBe(0.75);
  });

  it('restores the stored gain mode', () => {
    localStorage.setItem('monolith-gain-mode-v1', 'TURBO');
    expect(loadInitialGainMode()).toBe('TURBO');
  });

  it('falls back to HIGH for a missing or unknown gain mode', () => {
    expect(loadInitialGainMode()).toBe('HIGH');
    localStorage.setItem('monolith-gain-mode-v1', 'ULTRA');
    expect(loadInitialGainMode()).toBe('HIGH');
  });
});
