import { describe, expect, it } from 'vitest';
import { DEFAULT_WAVE_STYLE, parseWaveStyle, WAVE_STYLES } from '../src/utils/waveStyle';

describe('parseWaveStyle', () => {
  it('keeps every style this build paints', () => {
    for (const style of WAVE_STYLES) {
      expect(parseWaveStyle(style)).toBe(style);
    }
  });

  it('falls back to the comb for a missing or unknown value', () => {
    expect(parseWaveStyle(null)).toBe(DEFAULT_WAVE_STYLE);
    expect(parseWaveStyle(undefined)).toBe(DEFAULT_WAVE_STYLE);
    expect(parseWaveStyle('spectrogram')).toBe(DEFAULT_WAVE_STYLE);
    expect(parseWaveStyle('')).toBe(DEFAULT_WAVE_STYLE);
  });
});
