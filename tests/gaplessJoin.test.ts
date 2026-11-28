import { describe, expect, it } from 'vitest';
import {
  GAPLESS_COMMIT_LEAD_SECONDS,
  GAPLESS_LEAD_SECONDS,
  GAPLESS_MIN_SECONDS,
  gaplessSourceEnd,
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

  it('accepts the scheduler horizon as the window', () => {
    // The transport commits up to GAPLESS_COMMIT_LEAD_SECONDS ahead so a
    // throttled timer still lands inside the window.
    expect(
      planGaplessJoin({
        ...ready,
        remainingSeconds: GAPLESS_COMMIT_LEAD_SECONDS / 2,
        leadSeconds: GAPLESS_COMMIT_LEAD_SECONDS,
      })
    ).toEqual({ join: true, overlapSeconds: GAPLESS_COMMIT_LEAD_SECONDS / 2 });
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

  it('waits until the next file is decoded', () => {
    expect(planGaplessJoin({ ...ready, nextReady: false })).toEqual({
      join: false,
      reason: 'no-next',
    });
  });

  it('refuses a buffer that belongs to another graph rate', () => {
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

describe('gaplessSourceEnd', () => {
  it('adds the whole buffer to the start time', () => {
    expect(gaplessSourceEnd({ startedAt: 10, startOffset: 0, duration: 200 })).toBe(210);
  });

  it('moves the end with the seek offset', () => {
    expect(gaplessSourceEnd({ startedAt: 10, startOffset: 40, duration: 200 })).toBe(170);
  });

  it('clamps an offset past the end instead of returning a time before the start', () => {
    expect(gaplessSourceEnd({ startedAt: 10, startOffset: 500, duration: 200 })).toBe(10);
    expect(gaplessSourceEnd({ startedAt: 10, startOffset: -5, duration: 200 })).toBe(210);
  });

  it('ignores numbers a closed or unstarted source could carry', () => {
    expect(gaplessSourceEnd({ startedAt: Number.NaN, startOffset: Number.NaN, duration: 200 })).toBe(200);
    expect(gaplessSourceEnd({ startedAt: 5, startOffset: 0, duration: Number.NaN })).toBe(5);
  });
});
