import { computeAutoGainTrimDb } from './loudnessAnalyzer';

/**
 * How much the dock's analyzer should be corrected so a hot master and a quiet
 * one draw a similar shape.
 *
 * The measurement comes from the library metadata (`loudnessLufs` / `peakDb`,
 * written when the track was scanned), so it is known before the first bar is
 * painted. The dock is only a display: the correction is applied to the drawn
 * level, never to the audio.
 *
 * The analyzer sits *after* the auto-gain node, so whatever the engine already
 * trimmed for audibility is in the analyser data. Only the missing part is
 * applied here — otherwise an AGC-normalized track would be corrected twice and
 * hot masters would look dim. The target uses the same `computeAutoGainTrimDb`
 * as the audio path, so with auto gain on the correction is exactly zero.
 */

/** Final multiplier bounds: a stray measurement must not blank or saturate the strip. */
export const SPECTRUM_GAIN_MIN = 0.25;
export const SPECTRUM_GAIN_MAX = 3;

export interface SpectrumNormalizationInput {
  /** Integrated loudness of the track, in LUFS. */
  loudnessLufs?: number;
  /** Sample peak of the track, in dBFS (0 = full scale). */
  peakDb?: number;
  /** Trim the audio path already applies (auto gain), in dB. */
  appliedTrimDb?: number;
}

/**
 * dB of display normalization still missing after the audio trim.
 * Zero when the track has no loudness metadata: the strip keeps its old,
 * uncorrected behaviour instead of guessing.
 */
export function spectrumNormalizationDb({
  loudnessLufs,
  peakDb,
  appliedTrimDb = 0,
}: SpectrumNormalizationInput): number {
  if (loudnessLufs === undefined || !Number.isFinite(loudnessLufs)) return 0;

  const targetDb = computeAutoGainTrimDb(loudnessLufs, peakDb ?? -1.0);
  const appliedDb = Number.isFinite(appliedTrimDb) ? appliedTrimDb : 0;
  return Math.min(12, Math.max(-12, targetDb - appliedDb));
}

/** The same correction as a linear multiplier for the analyser's 0..1 levels. */
export function spectrumNormalizationGain(input: SpectrumNormalizationInput): number {
  const linear = Math.pow(10, spectrumNormalizationDb(input) / 20);
  return Math.min(SPECTRUM_GAIN_MAX, Math.max(SPECTRUM_GAIN_MIN, linear));
}
