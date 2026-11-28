import { describe, expect, it } from 'vitest';
import { computeAutoGainTrimDb, TARGET_LUFS } from '../src/utils/loudnessAnalyzer';
import {
  SPECTRUM_GAIN_MAX,
  SPECTRUM_GAIN_MIN,
  spectrumNormalizationDb,
  spectrumNormalizationGain,
} from '../src/utils/spectrumNormalization';

describe('spectrumNormalizationDb', () => {
  it('leaves a track without loudness metadata untouched', () => {
    expect(spectrumNormalizationDb({})).toBe(0);
    expect(spectrumNormalizationDb({ peakDb: -0.2 })).toBe(0);
    expect(spectrumNormalizationDb({ loudnessLufs: Number.NaN })).toBe(0);
  });

  it('cuts a hot master towards the target', () => {
    // A -6 LUFS master is 8 dB hotter than -14.
    expect(spectrumNormalizationDb({ loudnessLufs: TARGET_LUFS + 8, peakDb: -0.1 })).toBe(-8);
  });

  it('boosts a quiet master', () => {
    expect(spectrumNormalizationDb({ loudnessLufs: TARGET_LUFS - 4, peakDb: -12 })).toBeCloseTo(
      4,
      5
    );
  });

  it('never boosts past the peak headroom the file has', () => {
    // Quiet track whose peak sits at -1.5 dBFS: the trim can only be 0.7 dB.
    expect(spectrumNormalizationDb({ loudnessLufs: -30, peakDb: -1.5 })).toBeCloseTo(0.7, 5);
  });

  it('does not boost a track that already peaks at the ceiling', () => {
    expect(spectrumNormalizationDb({ loudnessLufs: -30, peakDb: -0.2 })).toBe(0);
  });

  it('applies exactly the trim the audio path would apply', () => {
    const lufs = -18.4;
    const peak = -3.1;
    expect(spectrumNormalizationDb({ loudnessLufs: lufs, peakDb: peak })).toBeCloseTo(
      computeAutoGainTrimDb(lufs, peak),
      5
    );
  });

  it('is zero once the audio path already applied that trim', () => {
    const lufs = -18.4;
    const peak = -3.1;
    const applied = computeAutoGainTrimDb(lufs, peak);
    expect(spectrumNormalizationDb({ loudnessLufs: lufs, peakDb: peak, appliedTrimDb: applied })).toBeCloseTo(0, 5);
  });

  it('keeps the display correction when auto gain is off', () => {
    expect(spectrumNormalizationDb({ loudnessLufs: TARGET_LUFS - 6, peakDb: -10, appliedTrimDb: 0 })).toBeCloseTo(6, 5);
  });

  it('does not over-cut when the audio trim is larger than the correction', () => {
    expect(spectrumNormalizationDb({ loudnessLufs: TARGET_LUFS, appliedTrimDb: 6 })).toBeCloseTo(-6, 5);
  });
});

describe('spectrumNormalizationGain', () => {
  it('is one for an uncorrected track', () => {
    expect(spectrumNormalizationGain({ loudnessLufs: TARGET_LUFS })).toBeCloseTo(1, 5);
  });

  it('turns a cut into a multiplier below one', () => {
    expect(spectrumNormalizationGain({ loudnessLufs: TARGET_LUFS + 6, peakDb: 0 })).toBeCloseTo(
      Math.pow(10, -6 / 20),
      5
    );
  });

  it('stays inside the display bounds', () => {
    expect(spectrumNormalizationGain({ loudnessLufs: -70 })).toBeLessThanOrEqual(SPECTRUM_GAIN_MAX);
    expect(spectrumNormalizationGain({ loudnessLufs: 0 })).toBeGreaterThanOrEqual(SPECTRUM_GAIN_MIN);
  });
});
