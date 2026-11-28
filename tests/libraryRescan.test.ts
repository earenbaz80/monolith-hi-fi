import { describe, expect, it, vi } from 'vitest';
import {
  FOCUS_RESCAN_MIN_INTERVAL_MS,
  scanFoldersSequentially,
  shouldRescanOnFocus,
} from '../src/services/libraryRescan';

const baseDecision = {
  autoScan: true,
  folderCount: 1,
  isScanning: false,
  lastRunAt: 0,
  now: 1_000_000,
};

describe('shouldRescanOnFocus', () => {
  it('rescans when automatic scanning is on and the throttle has elapsed', () => {
    expect(shouldRescanOnFocus(baseDecision)).toBe(true);
  });

  it('never rescans while automatic scanning is off', () => {
    expect(shouldRescanOnFocus({ ...baseDecision, autoScan: false })).toBe(false);
  });

  it('skips when there is no linked folder to rescan', () => {
    expect(shouldRescanOnFocus({ ...baseDecision, folderCount: 0 })).toBe(false);
  });

  it('skips while another scan is already running', () => {
    expect(shouldRescanOnFocus({ ...baseDecision, isScanning: true })).toBe(false);
  });

  it('throttles repeated focus changes until the interval elapses', () => {
    const lastRunAt = 500_000;
    expect(
      shouldRescanOnFocus({
        ...baseDecision,
        lastRunAt,
        now: lastRunAt + FOCUS_RESCAN_MIN_INTERVAL_MS - 1,
      })
    ).toBe(false);
    expect(
      shouldRescanOnFocus({
        ...baseDecision,
        lastRunAt,
        now: lastRunAt + FOCUS_RESCAN_MIN_INTERVAL_MS,
      })
    ).toBe(true);
  });

  it('honours a custom minimum interval', () => {
    expect(
      shouldRescanOnFocus({
        ...baseDecision,
        lastRunAt: 900_000,
        now: 900_500,
        minIntervalMs: 1_000,
      })
    ).toBe(false);
    expect(
      shouldRescanOnFocus({
        ...baseDecision,
        lastRunAt: 900_000,
        now: 901_000,
        minIntervalMs: 1_000,
      })
    ).toBe(true);
  });
});

describe('scanFoldersSequentially', () => {
  it('forwards the permission flag and counts granted folders', async () => {
    const scan = vi.fn(async () => true);

    const summary = await scanFoldersSequentially({
      folders: ['a', 'b'],
      requestPermissionIfPrompt: true,
      scan,
    });

    expect(summary).toEqual({ scanned: 2, blocked: 0 });
    expect(scan.mock.calls).toEqual([
      ['a', true],
      ['b', true],
    ]);
  });

  it('passes the silent flag for focus rescans', async () => {
    const scan = vi.fn(async () => true);

    await scanFoldersSequentially({
      folders: ['a'],
      requestPermissionIfPrompt: false,
      scan,
    });

    expect(scan).toHaveBeenCalledWith('a', false);
  });

  it('reports folders whose permission was not granted as blocked', async () => {
    const scan = vi.fn(async (folder: string) => folder === 'granted');

    const summary = await scanFoldersSequentially({
      folders: ['granted', 'prompt', 'denied'],
      requestPermissionIfPrompt: true,
      scan,
    });

    expect(summary).toEqual({ scanned: 1, blocked: 2 });
  });

  it('keeps scanning after a folder throws and marks only that one blocked', async () => {
    const scan = vi.fn(async (folder: string) => {
      if (folder === 'boom') throw new Error('handle revoked');
      return true;
    });

    const summary = await scanFoldersSequentially({
      folders: ['a', 'boom', 'c'],
      requestPermissionIfPrompt: false,
      scan,
    });

    expect(summary).toEqual({ scanned: 2, blocked: 1 });
    expect(scan).toHaveBeenCalledTimes(3);
  });

  it('returns an empty summary with no folders and never calls scan', async () => {
    const scan = vi.fn(async () => true);

    const summary = await scanFoldersSequentially({
      folders: [] as string[],
      requestPermissionIfPrompt: true,
      scan,
    });

    expect(summary).toEqual({ scanned: 0, blocked: 0 });
    expect(scan).not.toHaveBeenCalled();
  });
});
