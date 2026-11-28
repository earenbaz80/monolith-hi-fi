import { describe, expect, it } from 'vitest';
import {
  appendQueueId,
  appendQueueItem,
  computeNextTrackId,
  findPlayableTrack,
  insertAfterCurrent,
  insertIdAfterCurrent,
  moveQueueItem,
  removeQueueItemAt,
  resolvePlayableTrackId,
} from '../src/utils/playbackQueue';

const queue = (...ids: string[]) => ids.map((id) => ({ id }));

/** RNG that returns a fixed sequence, so a shuffle pick is predictable. */
function sequenceRandom(values: number[]): () => number {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

const threeTracks = queue('a', 'b', 'c');

describe('computeNextTrackId — manual skip without shuffle', () => {
  it('moves to the following track', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'a',
        repeat: 'off',
        shuffle: false,
        manual: true,
      })
    ).toBe('b');
  });

  it('stops at the end of the queue when Repeat is off', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'c',
        repeat: 'off',
        shuffle: false,
        manual: true,
      })
    ).toBeNull();
  });

  it('wraps to the first track when repeating all', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'c',
        repeat: 'all',
        shuffle: false,
        manual: true,
      })
    ).toBe('a');
  });
});

describe('computeNextTrackId — Repeat One (bug: a manual skip replayed the current track)', () => {
  it('moves forward on a manual skip instead of replaying the current track', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'a',
        repeat: 'one',
        shuffle: false,
        manual: true,
      })
    ).toBe('b');
  });

  it('still moves forward from the last track, wrapping to the first', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'c',
        repeat: 'one',
        shuffle: false,
        manual: true,
      })
    ).toBe('a');
  });

  it('replays the current track on an automatic advance', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'a',
        repeat: 'one',
        shuffle: false,
        manual: false,
      })
    ).toBe('a');
  });

  it('replays the staged track when the stage resolved Repeat One', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'a',
        repeat: 'one',
        shuffle: false,
        manual: false,
        upcomingTrackId: 'a',
      })
    ).toBe('a');
  });
});

describe('computeNextTrackId — automatic advance follows the staged target', () => {
  it('prefers the staged track over the sequential neighbour', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: false,
        manual: false,
        upcomingTrackId: 'c',
      })
    ).toBe('c');
  });

  it('advances sequentially when nothing is staged', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'b',
        repeat: 'off',
        shuffle: false,
        manual: false,
        upcomingTrackId: null,
      })
    ).toBe('c');
  });

  it('stops at the end of the queue when Repeat is off', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'c',
        repeat: 'off',
        shuffle: false,
        manual: false,
      })
    ).toBeNull();
  });
});

describe('computeNextTrackId — shuffle (bug: an advance could land on the playing track)', () => {
  it('skips the current track when the random draw picks it first', () => {
    // 0 → index 0 (the current track), 0.34 → index 1: the second draw wins.
    const random = sequenceRandom([0, 0.34]);
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: true,
        manual: true,
        random,
      })
    ).toBe('b');
  });

  it('never returns the current track even on a manual skip with Repeat One', () => {
    const random = sequenceRandom([0.9, 0.34]);
    const next = computeNextTrackId({
      queue: threeTracks,
      currentTrackId: 'c',
      repeat: 'one',
      shuffle: true,
      manual: true,
      random,
    });
    expect(next).toBe('b');
    expect(next).not.toBe('c');
  });

  it('plays the staged shuffle pick on an automatic advance', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: true,
        manual: false,
        upcomingTrackId: 'c',
      })
    ).toBe('c');
  });

  it('cannot shuffle away from a one-track queue', () => {
    const single = queue('a');
    expect(
      computeNextTrackId({
        queue: single,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: true,
        manual: true,
        random: () => 0,
      })
    ).toBe('a');
    expect(
      computeNextTrackId({
        queue: single,
        currentTrackId: 'a',
        repeat: 'off',
        shuffle: true,
        manual: true,
        random: () => 0,
      })
    ).toBeNull();
  });
});

describe('computeNextTrackId — missing tracks are skipped', () => {
  const missing = new Set(['b']);
  const playable = (track: { id: string }) => !missing.has(track.id);
  const mixed = [
    { id: 'a' },
    { id: 'b' },
    { id: 'c' },
  ];

  it('walks past a missing neighbour', () => {
    expect(
      computeNextTrackId({
        queue: mixed,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: false,
        manual: true,
        playable,
      })
    ).toBe('c');
  });

  it('stops when everything left is missing and Repeat is off', () => {
    expect(
      computeNextTrackId({
        queue: mixed,
        currentTrackId: 'a',
        repeat: 'off',
        shuffle: false,
        manual: true,
        playable: (track) => track.id === 'a',
      })
    ).toBeNull();
  });

  it('wraps over missing tracks when repeating all', () => {
    expect(
      computeNextTrackId({
        queue: mixed,
        currentTrackId: 'c',
        repeat: 'all',
        shuffle: false,
        manual: true,
        playable: (track) => track.id !== 'a',
      })
    ).toBe('b');
  });

  it('replays the current track when it is the only one left', () => {
    expect(
      computeNextTrackId({
        queue: mixed,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: false,
        manual: true,
        playable: (track) => track.id === 'a',
      })
    ).toBe('a');
  });

  it('never shuffles onto a missing track', () => {
    const next = computeNextTrackId({
      queue: mixed,
      currentTrackId: 'a',
      repeat: 'all',
      shuffle: true,
      manual: true,
      random: () => 0,
      playable,
    });

    expect(next).toBe('c');
  });

  it('drops a staged shuffle pick whose file is gone', () => {
    expect(
      computeNextTrackId({
        queue: mixed,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: true,
        manual: false,
        upcomingTrackId: 'b',
        playable,
      })
    ).toBe('c');
  });

  it('still replays the current track on Repeat One even if the neighbour is missing', () => {
    expect(
      computeNextTrackId({
        queue: mixed,
        currentTrackId: 'a',
        repeat: 'one',
        shuffle: false,
        manual: false,
        playable,
      })
    ).toBe('a');
  });

  it('keeps the previous behaviour when no playable filter is given', () => {
    expect(
      computeNextTrackId({
        queue: mixed,
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: false,
        manual: true,
      })
    ).toBe('b');
  });
});

describe('resolvePlayableTrackId', () => {
  const queue = (...ids: string[]) => ids.map((id) => ({ id }));
  const playable = (...ids: string[]) => (track: { id: string }) => ids.includes(track.id);

  it('returns a playable request untouched', () => {
    expect(
      resolvePlayableTrackId({
        queue: queue('a', 'b', 'c'),
        requestedId: 'a',
        playable: playable('a', 'c'),
      })
    ).toBe('a');
  });

  it('moves to the next playable track when the requested one is missing', () => {
    expect(
      resolvePlayableTrackId({
        queue: queue('a', 'b', 'c'),
        requestedId: 'b',
        playable: playable('a', 'c'),
      })
    ).toBe('c');
  });

  it('skips several missing tracks in a row', () => {
    expect(
      resolvePlayableTrackId({
        queue: queue('a', 'b', 'c', 'd'),
        requestedId: 'b',
        playable: playable('a', 'd'),
      })
    ).toBe('d');
  });

  it('wraps around when the missing track is at the end', () => {
    expect(
      resolvePlayableTrackId({
        queue: queue('a', 'b', 'c'),
        requestedId: 'c',
        playable: playable('a'),
      })
    ).toBe('a');
  });

  it('returns null when nothing in the queue can play', () => {
    expect(
      resolvePlayableTrackId({
        queue: queue('a', 'b'),
        requestedId: 'a',
        playable: () => false,
      })
    ).toBeNull();
  });

  it('returns an id that is not in the queue as it came', () => {
    expect(
      resolvePlayableTrackId({
        queue: queue('a', 'b'),
        requestedId: 'otra',
        playable: playable('a', 'b'),
      })
    ).toBe('otra');
  });

  it('keeps the identity when no playable filter is given', () => {
    expect(
      resolvePlayableTrackId({ queue: queue('a', 'b'), requestedId: 'b' })
    ).toBe('b');
  });

  it('returns the request for an empty queue', () => {
    expect(
      resolvePlayableTrackId({ queue: [] as { id: string }[], requestedId: 'a' })
    ).toBe('a');
  });
});

describe('findPlayableTrack', () => {
  const queue = (...ids: string[]) => ids.map((id) => ({ id }));
  const only = (...ids: string[]) => (track: { id: string }) => ids.includes(track.id);

  it('returns the first candidate when it is playable', () => {
    expect(
      findPlayableTrack({ queue: queue('a', 'b'), startIndex: 1, direction: 1 })
    ).toEqual({ id: 'b' });
  });

  it('walks backwards past a missing track', () => {
    // Prev from 'a' starts at the last index, which is missing.
    expect(
      findPlayableTrack({
        queue: queue('a', 'b', 'c'),
        startIndex: 2,
        direction: -1,
        playable: only('a', 'b'),
      })
    ).toEqual({ id: 'b' });
  });

  it('wraps around when the walk runs off the start', () => {
    expect(
      findPlayableTrack({
        queue: queue('a', 'b'),
        startIndex: 0,
        direction: -1,
        playable: only('b'),
      })
    ).toEqual({ id: 'b' });
  });

  it('stops at the edge when wrapping is disabled', () => {
    expect(
      findPlayableTrack({
        queue: queue('a', 'b', 'c'),
        startIndex: 1,
        direction: 1,
        playable: only('a'),
        wrap: false,
      })
    ).toBeNull();
  });

  it('returns null when nothing in the queue is playable', () => {
    expect(
      findPlayableTrack({
        queue: queue('a', 'b'),
        startIndex: 0,
        direction: 1,
        playable: () => false,
      })
    ).toBeNull();
  });

  it('returns null for an empty queue', () => {
    expect(findPlayableTrack({ queue: [], startIndex: 0, direction: 1 })).toBeNull();
  });
});

describe('computeNextTrackId — queue edge cases', () => {
  it('returns null for an empty queue', () => {
    expect(
      computeNextTrackId({
        queue: queue(),
        currentTrackId: 'a',
        repeat: 'all',
        shuffle: false,
        manual: true,
      })
    ).toBeNull();
  });

  it('falls back to the first track when the current one is not in the queue', () => {
    expect(
      computeNextTrackId({
        queue: threeTracks,
        currentTrackId: 'gone',
        repeat: 'all',
        shuffle: false,
        manual: true,
      })
    ).toBe('a');
  });

  it('only reads ids, so any { id } list works', () => {
    const next = computeNextTrackId({
      queue: [{ id: 1 }, { id: 2 }],
      currentTrackId: 1,
      repeat: 'all',
      shuffle: false,
      manual: true,
    });
    expect(next).toBe(2);
  });
});

describe('editing the queue', () => {
  it('moves a track forward and back', () => {
    expect(moveQueueItem(threeTracks, 0, 2).map((t) => t.id)).toEqual(['b', 'c', 'a']);
    expect(moveQueueItem(threeTracks, 2, 0).map((t) => t.id)).toEqual(['c', 'a', 'b']);
  });

  it('leaves the order alone when the move is a no-op or out of bounds', () => {
    expect(moveQueueItem(threeTracks, 1, 1).map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(moveQueueItem(threeTracks, -1, 1).map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(moveQueueItem(threeTracks, 1, 9).map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  it('never mutates the queue it was given', () => {
    const original = queue('a', 'b', 'c');
    const moved = moveQueueItem(original, 0, 1);

    expect(original.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(moved.map((t) => t.id)).toEqual(['b', 'a', 'c']);
  });

  it('removes the entry at an index', () => {
    expect(removeQueueItemAt(threeTracks, 1).map((t) => t.id)).toEqual(['a', 'c']);
    expect(removeQueueItemAt(threeTracks, 0).map((t) => t.id)).toEqual(['b', 'c']);
  });

  it('ignores a removal outside the queue', () => {
    expect(removeQueueItemAt(threeTracks, -1).map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(removeQueueItemAt(threeTracks, 3).map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  it('plays a track next, right after the current one', () => {
    const next = insertAfterCurrent(threeTracks, { id: 'z' }, 'a');
    expect(next.map((t) => t.id)).toEqual(['a', 'z', 'b', 'c']);
  });

  it('moves an already queued track to "next" instead of duplicating it', () => {
    const next = insertAfterCurrent(threeTracks, { id: 'c' }, 'a');
    expect(next.map((t) => t.id)).toEqual(['a', 'c', 'b']);
  });

  it('puts "next" first when the current track is not in the queue', () => {
    const next = insertAfterCurrent(threeTracks, { id: 'z' }, 'missing');
    expect(next.map((t) => t.id)).toEqual(['z', 'a', 'b', 'c']);
  });

  it('appends a track at the end, once', () => {
    expect(appendQueueItem(threeTracks, { id: 'z' }).map((t) => t.id)).toEqual(['a', 'b', 'c', 'z']);
    expect(appendQueueItem(threeTracks, { id: 'a' }).map((t) => t.id)).toEqual(['b', 'c', 'a']);
  });

  it('starts a queue from nothing', () => {
    expect(appendQueueItem([], { id: 'z' }).map((t) => t.id)).toEqual(['z']);
    expect(insertAfterCurrent([], { id: 'z' }, 'a').map((t) => t.id)).toEqual(['z']);
  });

  // The saved manual order is a list of ids, so the same two edits exist there.
  it('inserts an id right after the current one, once', () => {
    expect(insertIdAfterCurrent(['a', 'b', 'c'], 'z', 'a')).toEqual(['a', 'z', 'b', 'c']);
    expect(insertIdAfterCurrent(['a', 'b', 'c'], 'c', 'a')).toEqual(['a', 'c', 'b']);
  });

  it('puts a next id first when the current one is not in the list', () => {
    expect(insertIdAfterCurrent(['a', 'b'], 'z', 'missing')).toEqual(['z', 'a', 'b']);
  });

  it('appends an id at the end, once, without mutating the list', () => {
    const ids = ['a', 'b'];

    expect(appendQueueId(ids, 'z')).toEqual(['a', 'b', 'z']);
    expect(appendQueueId(ids, 'a')).toEqual(['b', 'a']);
    expect(insertIdAfterCurrent(ids, 'z', 'a')).toEqual(['a', 'z', 'b']);
    expect(ids).toEqual(['a', 'b']);
  });
});
