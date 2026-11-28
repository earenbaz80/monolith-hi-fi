/**
 * The seam between two tracks, kept as a value instead of `if`s in the engine.
 *
 * The transport decodes each file into an `AudioBuffer` and starts it with
 * `source.start(when)`, so track B is scheduled on the exact sample where track
 * A's buffer ends: no fade, no `ended` event in the middle. What is left to
 * decide is whether a given pair can be joined at all, and those failure modes
 * are the same ones that bit the media-element path:
 *
 * - joining too early throws away the tail of the outgoing track;
 * - joining too late (or not at all) leaves the hole this exists to remove;
 * - joining with a different graph rate is impossible: the buffer would play at
 *   the wrong speed, so the graph has to be rebuilt and the seam starts over.
 *
 * `leadSeconds` is the scheduler's horizon. The commit happens well ahead of the
 * seam (a hidden tab's timers can fire a second late) and `source.start` lands B
 * exactly at the end of A, so the horizon only says how much of the remainder
 * still counts as "this is the seam".
 */
export const GAPLESS_LEAD_SECONDS = 0.04;
/**
 * Below this the remainder is a scheduling accident rather than a seam: starting
 * the next file a few samples early or late is a click, and letting the queue
 * advance at its own pace is at least clean.
 */
export const GAPLESS_MIN_SECONDS = 0.008;
/**
 * How far ahead of the seam the engine commits. Wide enough that a timer
 * throttled in a background tab still fires inside the window; the join itself
 * is scheduled on the sample, so this never turns into audible overlap.
 */
export const GAPLESS_COMMIT_LEAD_SECONDS = 1.2;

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
  /** Seconds left in the outgoing track, as last measured from its buffer. */
  remainingSeconds: number;
  /** The next file is already decoded and ready to start. */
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
 * Whether this is the moment to schedule the next file, or why not.
 *
 * The overlap is exactly what is left of the outgoing track: it starts now and
 * runs to the end of the buffer, which is the window in which both files are
 * audible. The engine starts the incoming source at the end of that window, so
 * the two are contiguous on the context clock and nothing is truncated.
 */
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

  return { join: true, overlapSeconds: remainingSeconds };
}

export interface GaplessSourceEndInput {
  /** Context time the source was told to start. */
  startedAt: number;
  /** Buffer offset it started from; a seek moves it. */
  startOffset: number;
  /** Buffer duration. */
  duration: number;
}

/**
 * Context time at which a scheduled source reaches the end of its buffer.
 *
 * This is the number the seam is built on: `next.start(end)` is contiguous with
 * the outgoing buffer's last sample when both live in the same context. A seek
 * changes the offset, not the start time, so the end moves with it.
 */
export function gaplessSourceEnd({
  startedAt,
  startOffset,
  duration,
}: GaplessSourceEndInput): number {
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const offset = Number.isFinite(startOffset) ? Math.min(Math.max(startOffset, 0), total) : 0;
  const start = Number.isFinite(startedAt) ? startedAt : 0;
  return start + (total - offset);
}
