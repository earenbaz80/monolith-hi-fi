import { describe, expect, it } from 'vitest';
import {
  STORAGE_CRITICAL_RATIO,
  STORAGE_HIGH_RATIO,
  countEstimatedDurations,
  formatBytes,
  storagePressure,
} from '../src/services/libraryHealth';

describe('storagePressure', () => {
  it('stays quiet while there is room', () => {
    expect(storagePressure(1_000, 10_000)).toEqual({ ratio: 0.1, level: 'ok' });
  });

  it('warns from the high mark and escalates at the critical one', () => {
    expect(storagePressure(STORAGE_HIGH_RATIO * 10_000, 10_000)?.level).toBe('high');
    expect(storagePressure(STORAGE_CRITICAL_RATIO * 10_000, 10_000)?.level).toBe('critical');
  });

  it('clamps a usage above the quota instead of going over 100 %', () => {
    expect(storagePressure(15_000, 10_000)).toEqual({ ratio: 1, level: 'critical' });
  });

  it('returns nothing when the browser reports no usable quota', () => {
    expect(storagePressure(100, 0)).toBeNull();
    expect(storagePressure(100, -5)).toBeNull();
    expect(storagePressure(-1, 100)).toBeNull();
    expect(storagePressure(Number.NaN, 100)).toBeNull();
    expect(storagePressure(100, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('formatBytes', () => {
  it('scales to the largest unit that fits', () => {
    expect(formatBytes(12 * 1024)).toBe('12 KB');
    expect(formatBytes(820 * 1024 * 1024)).toBe('820 MB');
    expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.5 GB');
  });

  it('keeps one decimal below a hundred and rounds above it', () => {
    expect(formatBytes(1536 * 1024 * 1024)).toBe('1.5 GB');
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB');
  });

  it('falls back to zero rather than printing a broken size', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(-4)).toBe('0 MB');
    expect(formatBytes(Number.NaN)).toBe('0 MB');
  });
});

describe('countEstimatedDurations', () => {
  it('counts only the tracks with the placeholder duration', () => {
    expect(
      countEstimatedDurations([
        { durationEstimated: true },
        { durationEstimated: false },
        {},
        { durationEstimated: true },
      ])
    ).toBe(2);
  });

  it('returns zero for an empty library', () => {
    expect(countEstimatedDurations([])).toBe(0);
  });
});
