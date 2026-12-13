import { describe, expect, it } from 'vitest';
import {
  BUDS_RECONNECT_MS,
  BUDS_RETRY_BASE_MS,
  BUDS_RETRY_MAX_MS,
  budsRetryDelay,
} from '../src/utils/budsRetry';

describe('budsRetryDelay', () => {
  it('retries after ten seconds on the first miss', () => {
    expect(budsRetryDelay(0)).toBe(10_000);
    expect(budsRetryDelay(1)).toBe(10_000);
    expect(BUDS_RETRY_BASE_MS).toBe(10_000);
  });

  it('doubles while the attempts keep failing', () => {
    expect([2, 3, 4, 5].map(budsRetryDelay)).toEqual([20_000, 40_000, 80_000, 160_000]);
  });

  it('stops growing at five minutes', () => {
    expect(budsRetryDelay(6)).toBe(BUDS_RETRY_MAX_MS);
    expect(budsRetryDelay(50)).toBe(BUDS_RETRY_MAX_MS);
    expect(BUDS_RETRY_MAX_MS).toBe(300_000);
  });

  it('asks for the next attempt four seconds after a dropped socket', () => {
    expect(BUDS_RECONNECT_MS).toBe(4_000);
    // Much shorter than any backoff step: the pair is usually back in seconds.
    expect(BUDS_RECONNECT_MS).toBeLessThan(budsRetryDelay(0));
  });

  it('never waits less than the base, even for nonsense input', () => {
    expect(budsRetryDelay(-3)).toBe(10_000);
    expect(budsRetryDelay(Number.NaN)).toBe(10_000);
    expect(budsRetryDelay(Number.POSITIVE_INFINITY)).toBe(10_000);
  });

  it('counts whole misses only', () => {
    expect(budsRetryDelay(2.9)).toBe(20_000);
  });
});
