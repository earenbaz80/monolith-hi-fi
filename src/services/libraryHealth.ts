import type { Track } from '../types/audio';
import type { StorageEstimate } from '../utils/platform';

/**
 * Silent failures of the local library, made countable.
 *
 * An import can fail without saying so: IndexedDB may refuse the write (quota,
 * private mode), the storage quota may be nearly full, and a file whose header
 * cannot be read gets a placeholder duration. Each of those leaves a library
 * that looks fine until the user notices a missing track or a wrong length, so
 * the library sums them up and shows them.
 */

/** From here on the quota deserves a warning before the next import. */
export const STORAGE_HIGH_RATIO = 0.75;
/** From here on writes can fail: the warning says so instead of hinting. */
export const STORAGE_CRITICAL_RATIO = 0.9;

export type StorageLevel = 'ok' | 'high' | 'critical';

export interface StoragePressure {
  /** Used share of the quota, clamped to 0..1. */
  ratio: number;
  level: StorageLevel;
}

/** Null when the browser's numbers cannot be trusted (no quota, NaN, negative). */
export function storagePressure(usage: number, quota: number): StoragePressure | null {
  if (
    !Number.isFinite(usage) ||
    !Number.isFinite(quota) ||
    usage < 0 ||
    quota <= 0
  ) {
    return null;
  }
  const ratio = Math.min(1, usage / quota);
  const level: StorageLevel =
    ratio >= STORAGE_CRITICAL_RATIO ? 'critical' : ratio >= STORAGE_HIGH_RATIO ? 'high' : 'ok';
  return { ratio, level };
}

/** Short, locale-neutral size: `1.5 GB`, `820 MB`, `12 KB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}

/** Tracks still showing the 180 s placeholder because the file never loaded. */
export function countEstimatedDurations(
  tracks: Pick<Track, 'durationEstimated'>[]
): number {
  return tracks.filter((track) => track.durationEstimated).length;
}

export interface LibraryHealth {
  /** Bytes used and available for this origin, or null when unreported. */
  storage: StorageEstimate | null;
  /** Tracks IndexedDB refused to store in this session. */
  writeFailures: number;
  /** Tracks with a placeholder duration instead of the real one. */
  estimatedDurations: number;
}
