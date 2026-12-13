import type { Track } from '../types/audio';

/** What the deck can actually prove about the rate it is playing at. */
export type PlaybackRateStatus = 'NATIVE' | 'RESAMPLED' | 'SYNTH' | 'UNKNOWN';

export interface RateReadout {
  status: PlaybackRateStatus;
  /** Compact tag for the OLED line: "NATIVE 96kHz" / "RESAMP 96→48kHz". */
  tag: string;
  /**
   * The same reading in the width of a deck plate: "NAT 44k" / "44k→48k".
   * It comes from the same numbers as `tag`, so the plate and the panel can
   * never name different rates.
   */
  shortTag: string;
  /** Long form for the tooltip: what is, and is not, guaranteed. */
  title: string;
}

const kHz = (rate: number) => `${Math.round(rate / 1000)}kHz`;

/** "44k": the plate has room for the pair, not for the unit. */
const kShort = (rate: number) => `${Math.round(rate / 1000)}k`;

/**
 * The browser exposes the rate of its own graph, never the rate of the hardware
 * behind it, so the only claims the UI may make are: the file ran without
 * resampling, the browser refused the requested rate, or there was no file.
 * Anything else ("DAC 96kHz") asserts something the page cannot see.
 */
export function describePlaybackRate(
  track: Pick<Track, 'sourceType' | 'sourceSampleRate'>,
  engineRate: number,
  requestedRate: number | null
): RateReadout {
  if (track.sourceType === 'synth') {
    return {
      status: 'SYNTH',
      tag: `SYNTH ${kHz(engineRate)}`,
      shortTag: `SYN ${kShort(engineRate)}`,
      title: 'Synthesised inside the Web Audio graph: there is no source file rate.',
    };
  }

  if (!track.sourceSampleRate) {
    return {
      status: 'UNKNOWN',
      tag: `ENGINE ${kHz(engineRate)}`,
      shortTag: kShort(engineRate),
      title: 'The file header could not be read, so only the graph rate is known.',
    };
  }

  if (engineRate === track.sourceSampleRate) {
    return {
      status: 'NATIVE',
      tag: `NATIVE ${kHz(engineRate)}`,
      shortTag: `NAT ${kShort(engineRate)}`,
      title: `Running at the file's own ${kHz(engineRate)}: no resampling inside the page.`,
    };
  }

  // Only a request the browser turned down is worth naming: when it asked for
  // the rate the graph already runs at, the interesting pair is the file's rate
  // and the graph's, and "48→48" would be noise.
  const wanted =
    requestedRate && requestedRate !== engineRate ? requestedRate : track.sourceSampleRate;
  return {
    status: 'RESAMPLED',
    tag: `RESAMP ${kHz(wanted)}→${kHz(engineRate)}`,
    shortTag: `${kShort(wanted)}→${kShort(engineRate)}`,
    title: `Playing a ${kHz(wanted)} file through a ${kHz(engineRate)} graph: the page resamples it, and the output device decides the rest.`,
  };
}
