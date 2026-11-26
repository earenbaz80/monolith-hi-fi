import { describe, expect, it } from 'vitest';
import {
  computeAutoGainTrimDb,
  dbToLinear,
  MAX_AUTO_GAIN_BOOST_DB,
  MAX_AUTO_GAIN_CUT_DB,
  TARGET_LUFS,
} from '../src/utils/loudnessAnalyzer';

describe('computeAutoGainTrimDb', () => {
  it('returns no trim when loudness is unknown', () => {
    expect(computeAutoGainTrimDb(undefined, -3)).toBe(0);
    expect(computeAutoGainTrimDb(Number.NaN, -3)).toBe(0);
  });

  it('boosts a quiet track by the delta when headroom allows', () => {
    // -15.2 LUFS → +1.2 dB, peak -2.4 dBFS leaves 1.6 dB of headroom.
    expect(computeAutoGainTrimDb(-15.2, -2.4)).toBeCloseTo(1.2, 5);
  });

  it('never boosts past the remaining headroom', () => {
    // Peak at -1.0 dBFS leaves only 0.2 dB before the -0.8 dBFS ceiling.
    expect(computeAutoGainTrimDb(-24, -1.0)).toBeCloseTo(0.2, 5);
  });

  it('does not boost at all when the peak is already above the ceiling', () => {
    // Regression: the old code fell back to the maximum boost when headroom <= 0.
    expect(computeAutoGainTrimDb(-10, -0.5)).toBeCloseTo(-4, 5);
    expect(computeAutoGainTrimDb(-30, 0)).toBeLessThanOrEqual(0);
  });

  it('caps a very quiet track at the maximum boost', () => {
    expect(computeAutoGainTrimDb(-40, -20)).toBe(MAX_AUTO_GAIN_BOOST_DB);
  });

  it('attenuates by the real delta when it is smaller than the cap', () => {
    // -3 LUFS against a -14 LUFS target is -11 dB, inside the -12 dB limit.
    expect(computeAutoGainTrimDb(-3, -1)).toBeCloseTo(-11, 5);
  });

  it('caps attenuation for very loud tracks', () => {
    expect(computeAutoGainTrimDb(-2, -1)).toBe(MAX_AUTO_GAIN_CUT_DB);
  });

  it('honours a custom target loudness but still caps the boost', () => {
    // A -10 LUFS target would ask for +10 dB, clamped to the 9 dB ceiling.
    expect(computeAutoGainTrimDb(-20, -10, -10)).toBe(MAX_AUTO_GAIN_BOOST_DB);
    expect(TARGET_LUFS).toBe(-14);
  });
});

describe('dbToLinear', () => {
  it('converts decibels to a linear gain factor', () => {
    expect(dbToLinear(0)).toBeCloseTo(1, 10);
    expect(dbToLinear(-6)).toBeCloseTo(0.501187, 5);
    expect(dbToLinear(6)).toBeCloseTo(1.995262, 5);
  });
});
