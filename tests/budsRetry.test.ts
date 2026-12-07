import { describe, expect, it } from 'vitest';
import {
  BUDS_RETRY_BASE_MS,
  BUDS_RETRY_MAX_MS,
  budsRetryDelay,
} from '../src/utils/budsRetry';

describe('budsRetryDelay', () => {
  it('retries after a minute on the first miss', () => {
    expect(budsRetryDelay(0)).toBe(60_000);
    expect(budsRetryDelay(1)).toBe(60_000);
    expect(BUDS_RETRY_BASE_MS).toBe(60_000);
  });

  it('doubles while the attempts keep failing', () => {
    expect([2, 3, 4, 5].map(budsRetryDelay)).toEqual([120_000, 240_000, 480_000, 900_000]);
  });

  it('stops growing at a quarter of an hour', () => {
    expect(budsRetryDelay(6)).toBe(BUDS_RETRY_MAX_MS);
    expect(budsRetryDelay(50)).toBe(BUDS_RETRY_MAX_MS);
    expect(BUDS_RETRY_MAX_MS).toBe(900_000);
  });

  it('never waits less than the base, even for nonsense input', () => {
    expect(budsRetryDelay(-3)).toBe(60_000);
    expect(budsRetryDelay(Number.NaN)).toBe(60_000);
    expect(budsRetryDelay(Number.POSITIVE_INFINITY)).toBe(60_000);
  });

  it('counts whole misses only', () => {
    expect(budsRetryDelay(2.9)).toBe(120_000);
  });
});
