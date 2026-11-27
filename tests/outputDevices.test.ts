// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OUTPUT_DEVICE_STORAGE_KEY,
  isOutputSelectionSupported,
  listOutputDevices,
  loadStoredOutputDevice,
  storeOutputDevice,
} from '../src/utils/outputDevices';

describe('output device storage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('remembers a chosen device and forgetting it returns to the default', () => {
    expect(loadStoredOutputDevice()).toBeNull();
    storeOutputDevice('dac-usb');
    expect(loadStoredOutputDevice()).toBe('dac-usb');
    expect(localStorage.getItem(OUTPUT_DEVICE_STORAGE_KEY)).toBe('dac-usb');

    storeOutputDevice(null);
    expect(loadStoredOutputDevice()).toBeNull();
    expect(localStorage.getItem(OUTPUT_DEVICE_STORAGE_KEY)).toBeNull();
  });

  it('ignores an empty stored value', () => {
    localStorage.setItem(OUTPUT_DEVICE_STORAGE_KEY, '');
    expect(loadStoredOutputDevice()).toBeNull();
  });

  it('keeps only routable output devices from enumeration', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' },
          { kind: 'audiooutput', deviceId: 'speakers', label: 'Speakers' },
          // The anonymised entry Chrome reports before any permission is granted.
          { kind: 'audiooutput', deviceId: '', label: '' },
          { kind: 'audiooutput', deviceId: 'dac', label: 'USB DAC' },
        ],
      },
    });

    await expect(listOutputDevices()).resolves.toEqual([
      { deviceId: 'speakers', label: 'Speakers' },
      { deviceId: 'dac', label: 'USB DAC' },
    ]);
  });

  it('reports support from setSinkId on the AudioContext prototype', () => {
    // Real AudioContexts expose setSinkId on the prototype.
    class WithSink {
      setSinkId() {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('AudioContext', WithSink);
    expect(isOutputSelectionSupported()).toBe(true);

    class WithoutSink {}
    vi.stubGlobal('AudioContext', WithoutSink);
    expect(isOutputSelectionSupported()).toBe(false);
  });
});
