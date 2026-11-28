import { describe, expect, it } from 'vitest';
import {
  GAPLESS_DRAIN_FALLBACK_SECONDS,
  GAPLESS_LEAD_SECONDS,
  GAPLESS_MAX_JOIN_DELAY_SECONDS,
  GAPLESS_MIN_SECONDS,
  GAPLESS_TARGET_OVERLAP_SECONDS,
  gaplessJoinDelayAfterClockEnd,
  planGaplessJoin,
} from '../src/utils/gaplessJoin';

const ready = {
  remainingSeconds: 0.03,
  nextReady: true,
  sameRate: true,
  sameTrack: false,
  alreadyJoined: false,
  playing: true,
};

describe('planGaplessJoin', () => {
  it('joins inside the lead window and overlaps exactly the remaining time', () => {
    const decision = planGaplessJoin(ready);

    expect(decision).toEqual({ join: true, overlapSeconds: 0.03 });
  });

  it('waits while there is still time left before the lead', () => {
    expect(planGaplessJoin({ ...ready, remainingSeconds: GAPLESS_LEAD_SECONDS + 0.02 })).toEqual({
      join: false,
      reason: 'early',
    });
  });

  it('joins right at the lead edge', () => {
    expect(planGaplessJoin({ ...ready, remainingSeconds: GAPLESS_LEAD_SECONDS })).toEqual({
      join: true,
      overlapSeconds: GAPLESS_LEAD_SECONDS,
    });
  });

  it('refuses a remainder too short to fade without a click', () => {
    expect(planGaplessJoin({ ...ready, remainingSeconds: GAPLESS_MIN_SECONDS / 2 })).toEqual({
      join: false,
      reason: 'late',
    });
  });

  it('never joins a paused deck', () => {
    expect(planGaplessJoin({ ...ready, playing: false })).toEqual({
      join: false,
      reason: 'paused',
    });
  });

  it('joins a seam only once', () => {
    expect(planGaplessJoin({ ...ready, alreadyJoined: true })).toEqual({
      join: false,
      reason: 'joined',
    });
  });

  it('waits until the standby deck has buffered the file', () => {
    expect(planGaplessJoin({ ...ready, nextReady: false })).toEqual({
      join: false,
      reason: 'no-next',
    });
  });

  it('refuses a file that would rebuild the graph at another rate', () => {
    expect(planGaplessJoin({ ...ready, sameRate: false })).toEqual({
      join: false,
      reason: 'rate',
    });
  });

  it('does not join a track onto itself', () => {
    expect(planGaplessJoin({ ...ready, sameTrack: true })).toEqual({
      join: false,
      reason: 'same-track',
    });
  });

  it('treats an unreadable remainder as unknown instead of joining blindly', () => {
    expect(planGaplessJoin({ ...ready, remainingSeconds: Number.NaN })).toEqual({
      join: false,
      reason: 'unknown',
    });
    expect(planGaplessJoin({ ...ready, remainingSeconds: Number.POSITIVE_INFINITY })).toEqual({
      join: false,
      reason: 'unknown',
    });
  });

  it('never returns an overlap longer than the remaining time', () => {
    const decision = planGaplessJoin({ ...ready, remainingSeconds: 0.012 });

    expect(decision).toEqual({ join: true, overlapSeconds: 0.012 });
  });
});

describe('gaplessJoinDelayAfterClockEnd', () => {
  it('waits out the drain the incoming file does not have to pay', () => {
    expect(gaplessJoinDelayAfterClockEnd({ drainSeconds: 0.24, latencySeconds: 0.06 })).toBeCloseTo(
      0.24 - 0.06 - GAPLESS_TARGET_OVERLAP_SECONDS,
      5
    );
  });

  it('starts immediately when the latency already covers the drain', () => {
    expect(gaplessJoinDelayAfterClockEnd({ drainSeconds: 0.05, latencySeconds: 0.06 })).toBe(0);
  });

  it('never returns a negative wait', () => {
    expect(gaplessJoinDelayAfterClockEnd({ drainSeconds: 0, latencySeconds: 0.4 })).toBe(0);
  });

  it('falls back to the default drain when the measurement is unusable', () => {
    expect(
      gaplessJoinDelayAfterClockEnd({ drainSeconds: Number.NaN, latencySeconds: 0 })
    ).toBeCloseTo(GAPLESS_DRAIN_FALLBACK_SECONDS - GAPLESS_TARGET_OVERLAP_SECONDS, 5);
  });

  it('clamps a runaway drain instead of waiting forever', () => {
    expect(gaplessJoinDelayAfterClockEnd({ drainSeconds: 9, latencySeconds: 0 })).toBe(
      GAPLESS_MAX_JOIN_DELAY_SECONDS
    );
  });

  it('honours a requested overlap', () => {
    expect(
      gaplessJoinDelayAfterClockEnd({
        drainSeconds: 0.2,
        latencySeconds: 0.05,
        targetOverlapSeconds: 0.08,
      })
    ).toBeCloseTo(0.07, 5);
  });
});
