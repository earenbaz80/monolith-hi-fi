/**
 * Plans for joining the next track to the end of the current one, without the
 * silence the transport leaves today.
 *
 * Measured on this engine (media elements into a Web Audio graph): the element clock
 * stops at `duration` while its buffered tail is still sounding, and `ended`
 * arrives 0.13–0.26 s later depending on the output device. A join scheduled off
 * `currentTime` therefore plays the next file on top of that tail, and one
 * scheduled off `ended` leaves a hole instead. These functions keep the decision
 * pure and tested so the chain is only touched once a sample-accurate source
 * exists: decoding into an `AudioBuffer` and calling `source.start(when)` is the
 * only way to land on the seam, and it replaces the element path rather than
 * layering on it.
 *
 * The failure modes the plan must keep explicit:
 *
 * - joining too early throws away the tail of the outgoing track;
 * - joining too late (or not at all) leaves the silence this exists to remove;
 * - joining with a different graph rate would need a rebuilt context, which
 *   cannot be joined at all.
 */
export const GAPLESS_LEAD_SECONDS = 0.04;
/**
 * Below this the overlap is shorter than a fade can be and the outgoing deck
 * would be cut mid-level, which clicks. Letting the element end is cheaper.
 */
export const GAPLESS_MIN_SECONDS = 0.008;

export type GaplessSkipReason =
  | 'paused'
  | 'joined'
  | 'same-track'
  | 'no-next'
  | 'rate'
  | 'unknown'
  | 'early'
  | 'late';

export interface GaplessJoinInput {
  /** Seconds left in the outgoing track, as last measured from its element. */
  remainingSeconds: number;
  /** The standby deck already buffered the next file. */
  nextReady: boolean;
  /** Next file can run in the graph that is already open. */
  sameRate: boolean;
  /** The "next" track is the one already playing (Repeat One). */
  sameTrack: boolean;
  /** This seam has already been joined. */
  alreadyJoined: boolean;
  /** The outgoing deck is actually producing sound. */
  playing: boolean;
  leadSeconds?: number;
}

export type GaplessJoinDecision =
  | { join: true; overlapSeconds: number }
  | { join: false; reason: GaplessSkipReason };

/**
 * A media element reports `currentTime === duration` while its last buffered
 * audio is still playing: the `ended` event arrives after that drain. Starting
 * the next file when the clock ends would therefore play it ~200 ms too early,
 * on top of the outgoing track. The join is delayed by the drain measured on
 * the previous seam, minus the output latency the new file also pays.
 */
export const GAPLESS_DRAIN_FALLBACK_SECONDS = 0.14;
export const GAPLESS_MAX_JOIN_DELAY_SECONDS = 0.4;
export const GAPLESS_TARGET_OVERLAP_SECONDS = 0.03;

export interface GaplessDrainDelayInput {
  /** Seconds between the clock reaching the end and the `ended` event. */
  drainSeconds: number;
  /** Output latency of the graph the incoming file will also pay. */
  latencySeconds: number;
  targetOverlapSeconds?: number;
}

/** How long to wait after the outgoing clock ends before starting the next file. */
export function gaplessJoinDelayAfterClockEnd({
  drainSeconds,
  latencySeconds,
  targetOverlapSeconds = GAPLESS_TARGET_OVERLAP_SECONDS,
}: GaplessDrainDelayInput): number {
  const drain = Number.isFinite(drainSeconds)
    ? Math.min(Math.max(drainSeconds, 0), 0.6)
    : GAPLESS_DRAIN_FALLBACK_SECONDS;
  const latency = Number.isFinite(latencySeconds) ? Math.min(Math.max(latencySeconds, 0), 0.4) : 0;
  const overlap = Number.isFinite(targetOverlapSeconds)
    ? Math.min(Math.max(targetOverlapSeconds, 0), 0.1)
    : GAPLESS_TARGET_OVERLAP_SECONDS;
  // Never negative: after the clock ends the only thing left is waiting.
  return Math.min(Math.max(drain - latency - overlap, 0), GAPLESS_MAX_JOIN_DELAY_SECONDS);
}

export function planGaplessJoin({
  remainingSeconds,
  nextReady,
  sameRate,
  sameTrack,
  alreadyJoined,
  playing,
  leadSeconds = GAPLESS_LEAD_SECONDS,
}: GaplessJoinInput): GaplessJoinDecision {
  if (!playing) return { join: false, reason: 'paused' };
  if (alreadyJoined) return { join: false, reason: 'joined' };
  if (sameTrack) return { join: false, reason: 'same-track' };
  if (!nextReady) return { join: false, reason: 'no-next' };
  if (!sameRate) return { join: false, reason: 'rate' };
  if (!Number.isFinite(remainingSeconds) || remainingSeconds < 0) {
    return { join: false, reason: 'unknown' };
  }
  if (remainingSeconds > leadSeconds) return { join: false, reason: 'early' };
  if (remainingSeconds < GAPLESS_MIN_SECONDS) return { join: false, reason: 'late' };

  // The overlap is exactly what is left of the outgoing track, so its fade
  // reaches silence at the sample where the file ends: nothing is truncated
  // and there is no hole between the two.
  return { join: true, overlapSeconds: remainingSeconds };
}
