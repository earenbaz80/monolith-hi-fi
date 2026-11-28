import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_IMPORT_CONCURRENCY,
  runWithConcurrency,
  type ImportProgress,
} from '../src/services/importBatch';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

describe('runWithConcurrency', () => {
  it('runs every item and reports progress after each one', async () => {
    const seen: number[] = [];
    const progress: ImportProgress[] = [];

    const result = await runWithConcurrency({
      items: ['a', 'b', 'c'],
      concurrency: 1,
      run: async (item) => {
        seen.push(item.length);
      },
      onProgress: (value) => progress.push(value),
    });

    expect(seen).toEqual([1, 1, 1]);
    expect(result).toEqual({ completed: 3, failed: 0, cancelled: false });
    expect(progress).toEqual([
      { completed: 1, total: 3, cancelled: false },
      { completed: 2, total: 3, cancelled: false },
      { completed: 3, total: 3, cancelled: false },
    ]);
  });

  it('never keeps more than `concurrency` items in flight', async () => {
    let active = 0;
    let maxActive = 0;

    const result = await runWithConcurrency({
      items: Array.from({ length: 12 }, (_, index) => index),
      concurrency: 3,
      run: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await tick();
        active -= 1;
      },
    });

    expect(maxActive).toBe(3);
    expect(result.completed).toBe(12);
  });

  it('caps the default concurrency too', async () => {
    let active = 0;
    let maxActive = 0;

    await runWithConcurrency({
      items: Array.from({ length: 30 }, (_, index) => index),
      run: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await tick();
        active -= 1;
      },
    });

    expect(maxActive).toBe(DEFAULT_IMPORT_CONCURRENCY);
  });

  it('clamps a concurrency below one', async () => {
    let active = 0;
    let maxActive = 0;

    const result = await runWithConcurrency({
      items: [1, 2, 3],
      concurrency: 0,
      run: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await tick();
        active -= 1;
      },
    });

    expect(maxActive).toBe(1);
    expect(result.completed).toBe(3);
  });

  it('stops starting new work once cancelled', async () => {
    const processed: number[] = [];
    let cancelled = false;

    const result = await runWithConcurrency({
      items: [1, 2, 3, 4, 5],
      concurrency: 1,
      isCancelled: () => cancelled,
      run: async (item) => {
        processed.push(item);
        cancelled = true;
      },
    });

    expect(processed).toEqual([1]);
    expect(result).toEqual({ completed: 1, failed: 0, cancelled: true });
  });

  it('does nothing when cancelled before it starts', async () => {
    const run = vi.fn(async () => {});

    const result = await runWithConcurrency({
      items: [1, 2],
      isCancelled: () => true,
      run,
    });

    expect(run).not.toHaveBeenCalled();
    expect(result).toEqual({ completed: 0, failed: 0, cancelled: true });
  });

  it('reports a cancelled run once more so the UI can close the bar', async () => {
    const progress: ImportProgress[] = [];

    await runWithConcurrency({
      items: [1, 2],
      concurrency: 1,
      isCancelled: () => progress.length >= 1,
      run: async () => {},
      onProgress: (value) => progress.push(value),
    });

    expect(progress.at(-1)).toEqual({ completed: 1, total: 2, cancelled: true });
  });

  it('counts a failing item and keeps going', async () => {
    const result = await runWithConcurrency({
      items: [1, 2, 3],
      concurrency: 1,
      run: async (item) => {
        if (item === 2) throw new Error('unreadable');
      },
    });

    expect(result).toEqual({ completed: 3, failed: 1, cancelled: false });
  });

  it('passes the position of each item', async () => {
    const indexes: number[] = [];

    await runWithConcurrency({
      items: ['a', 'b', 'c'],
      concurrency: 1,
      run: async (_item, index) => {
        indexes.push(index);
      },
    });

    expect(indexes).toEqual([0, 1, 2]);
  });

  it('does nothing with an empty list', async () => {
    const onProgress = vi.fn();
    const run = vi.fn(async () => {});

    const result = await runWithConcurrency({ items: [], onProgress, run });

    expect(result).toEqual({ completed: 0, failed: 0, cancelled: false });
    expect(run).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });
});
