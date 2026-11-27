import { describe, expect, it } from 'vitest';
import type { Track } from '../src/types/audio';
import {
  createLyricsPrefetchQueue,
  LRCLIB_MIN_INTERVAL_MS,
} from '../src/services/lyricsPrefetch';

const track = (id: string): Track => ({
  id,
  indexLabel: '00',
  title: id,
  artist: 'Artist',
  album: 'Album',
  duration: 100,
  format: 'WAV',
  sampleRate: '44 kHz',
  bitDepth: '16-bit',
  genre: 'Test',
  notes: '',
  sourceType: 'file',
});

describe('createLyricsPrefetchQueue', () => {
  it('looks tracks up one at a time with a pause between requests', async () => {
    const order: string[] = [];
    const pauses: number[] = [];
    const queue = createLyricsPrefetchQueue({
      lookup: async (target) => {
        order.push(target.id);
        return true;
      },
      wait: async (ms) => {
        pauses.push(ms);
      },
    });

    queue.enqueue([track('a'), track('b'), track('c')]);
    await queue.drain();

    expect(order).toEqual(['a', 'b', 'c']);
    // Three tracks, two gaps: the last request does not wait for nothing.
    expect(pauses).toEqual([LRCLIB_MIN_INTERVAL_MS, LRCLIB_MIN_INTERVAL_MS]);
  });

  it('does not queue the same track twice', async () => {
    const order: string[] = [];
    const queue = createLyricsPrefetchQueue({
      lookup: async (target) => {
        order.push(target.id);
        return true;
      },
      wait: async () => {},
    });

    expect(queue.enqueue(track('a'))).toBe(1);
    expect(queue.enqueue([track('a'), track('b')])).toBe(1);
    await queue.drain();

    expect(order).toEqual(['a', 'b']);
    expect(queue.pending()).toBe(0);
  });

  it('drops what is pending after clear without cutting the lookup in flight', async () => {
    const looked: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queue = createLyricsPrefetchQueue({
      lookup: async (target) => {
        looked.push(target.id);
        if (target.id === 'a') await gate;
        return true;
      },
      wait: async () => {},
    });

    queue.enqueue([track('a'), track('b'), track('c')]);
    queue.clear();
    release();
    await queue.drain();

    expect(looked).toEqual(['a']);
    expect(queue.pending()).toBe(0);
  });

  it('keeps going when one lookup throws', async () => {
    const settled: Array<[string, boolean]> = [];
    const queue = createLyricsPrefetchQueue({
      lookup: async (target) => {
        if (target.id === 'a') throw new Error('offline');
        return true;
      },
      wait: async () => {},
      onSettled: (target, found) => settled.push([target.id, found]),
    });

    queue.enqueue([track('a'), track('b')]);
    await queue.drain();

    expect(settled).toEqual([
      ['a', false],
      ['b', true],
    ]);
  });
});
