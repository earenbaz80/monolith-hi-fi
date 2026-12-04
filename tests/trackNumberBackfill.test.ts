import { describe, expect, it, vi } from 'vitest';
import { backfillTrackNumbers, type TrackNumberRead } from '../src/services/trackNumberBackfill';
import type { Track } from '../src/types/audio';

const track = (id: string, trackNo?: number): Track => ({
  id,
  indexLabel: '00',
  title: id,
  artist: 'Artist',
  album: 'Album',
  duration: 180,
  format: 'MP3',
  sampleRate: '44.1 kHz',
  bitDepth: '16 bit',
  genre: 'Local Hi-Res',
  notes: '',
  sourceType: 'file',
  ...(trackNo === undefined ? {} : { trackNo }),
});

type Updates = readonly { id: string; patch: { trackNo: number } }[];

const number = (value: number): TrackNumberRead => ({ kind: 'number', value });
const none: TrackNumberRead = { kind: 'none' };

describe('backfillTrackNumbers', () => {
  it('reads only rows without a number and writes the ones the tags carry', async () => {
    const readTrackNo = vi.fn(async (item: Track) =>
      item.id === 'b' ? number(7) : none
    );
    const writeBatch = vi.fn(async (_updates: Updates) => true);

    const outcome = await backfillTrackNumbers({
      tracks: [track('a'), track('b'), track('c', 4)],
      readTrackNo,
      writeBatch,
      concurrency: 1,
    });

    expect(readTrackNo.mock.calls.map(([item]) => item.id)).toEqual(['a', 'b']);
    expect(writeBatch).toHaveBeenCalledTimes(1);
    expect(writeBatch).toHaveBeenCalledWith([{ id: 'b', patch: { trackNo: 7 } }]);
    expect(outcome.result).toEqual({
      scanned: 2,
      updated: 1,
      none: 1,
      unreadable: 0,
      failedWrites: 0,
    });
    expect(outcome.cancelled).toBe(false);
  });

  it('flushes in batches of the given size', async () => {
    const writeBatch = vi.fn(async (_updates: Updates) => true);

    const outcome = await backfillTrackNumbers({
      tracks: [track('a'), track('b'), track('c')],
      readTrackNo: async () => number(1),
      writeBatch,
      concurrency: 1,
      batchSize: 2,
    });

    expect(writeBatch.mock.calls.map(([updates]) => updates.length)).toEqual([2, 1]);
    expect(outcome.result.updated).toBe(3);
  });

  it('counts a head that never arrives and keeps going', async () => {
    const readTrackNo = async (item: Track): Promise<TrackNumberRead> => {
      if (item.id === 'b') throw new Error('SAF refused');
      return number(2);
    };
    const writeBatch = vi.fn(async (_updates: Updates) => true);

    const outcome = await backfillTrackNumbers({
      tracks: [track('a'), track('b'), track('c')],
      readTrackNo,
      writeBatch,
      concurrency: 1,
    });

    expect(outcome.result).toMatchObject({ scanned: 3, updated: 2, unreadable: 1 });
    expect(writeBatch).toHaveBeenCalledTimes(1);
  });

  it('stops at the first refused batch and keeps what it already wrote', async () => {
    const readTrackNo = vi.fn(async () => number(5));
    const writeBatch = vi.fn(async (_updates: Updates) => writeBatch.mock.calls.length === 1);

    const outcome = await backfillTrackNumbers({
      tracks: [track('a'), track('b'), track('c')],
      readTrackNo,
      writeBatch,
      concurrency: 1,
      batchSize: 1,
    });

    expect(outcome.cancelled).toBe(true);
    expect(outcome.result.failedWrites).toBe(1);
    expect(outcome.result.updated).toBe(1);
    expect(readTrackNo).toHaveBeenCalledTimes(2);
  });

  it('reports progress up to the total', async () => {
    const progress: [number, number][] = [];

    await backfillTrackNumbers({
      tracks: [track('a'), track('b')],
      readTrackNo: async () => none,
      writeBatch: async () => true,
      concurrency: 1,
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it('does nothing when every row already has a number', async () => {
    const readTrackNo = vi.fn(async () => number(1));
    const writeBatch = vi.fn(async (_updates: Updates) => true);

    const outcome = await backfillTrackNumbers({
      tracks: [track('a', 3), track('b', 4)],
      readTrackNo,
      writeBatch,
    });

    expect(readTrackNo).not.toHaveBeenCalled();
    expect(writeBatch).not.toHaveBeenCalled();
    expect(outcome.result.scanned).toBe(0);
  });
});
