/**
 * Shapes the dock's analyzer can take. All of them read the same analyser
 * frame: the choice is a look, not a different measurement.
 *
 * - `bars`   the classic comb that grows from the bottom edge;
 * - `mirror` the same comb reflected around the middle line;
 * - `led`    segmented columns, the VU-ladder look;
 * - `scope`  a single oscilloscope trace of the time domain;
 * - `ribbon` the same trace as a symmetric, filled band;
 * - `matrix` the spectrum quantised into a lattice of dots;
 * - `radial` the spectrum as a fan of spokes around the base of the strip.
 */
export type WaveStyle = 'bars' | 'mirror' | 'led' | 'scope' | 'ribbon' | 'matrix' | 'radial';

export const WAVE_STYLES: WaveStyle[] = [
  'bars',
  'mirror',
  'led',
  'scope',
  'ribbon',
  'matrix',
  'radial',
];

export const DEFAULT_WAVE_STYLE: WaveStyle = 'bars';

/** A stored value is only trusted when it is a style this build can paint. */
export function parseWaveStyle(value: string | null | undefined): WaveStyle {
  return WAVE_STYLES.includes(value as WaveStyle) ? (value as WaveStyle) : DEFAULT_WAVE_STYLE;
}
