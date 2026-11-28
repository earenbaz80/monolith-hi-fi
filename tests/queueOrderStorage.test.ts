import { describe, expect, it } from 'vitest';
import {
  LIBRARY_CONTAINER_ID,
  parseQueueOrderStore,
  readQueueOrder,
  reconcileQueueOrder,
  serializeQueueOrderStore,
  writeQueueOrder,
} from '../src/utils/queueOrderStorage';

describe('parseQueueOrderStore', () => {
  it('reads an empty map from a missing or unreadable payload', () => {
    expect(parseQueueOrderStore(null)).toEqual({});
    expect(parseQueueOrderStore('')).toEqual({});
    expect(parseQueueOrderStore('no es json')).toEqual({});
  });

  it('ignores payloads that are not an object of lists', () => {
    expect(parseQueueOrderStore('null')).toEqual({});
    expect(parseQueueOrderStore('[1,2]')).toEqual({});
    expect(parseQueueOrderStore('"hola"')).toEqual({});
    expect(parseQueueOrderStore('{"all":"a,b"}')).toEqual({});
  });

  it('keeps the containers it can use and drops the rest', () => {
    expect(
      parseQueueOrderStore(
        JSON.stringify({
          all: ['a', 'b'],
          'pl-1': ['c'],
          roto: ['a', 3, '', null],
          vacio: [],
          cosa: { nope: true },
        })
      )
      // `roto` keeps its one usable id and loses the rest; a container with
      // nothing usable is not saved at all.
    ).toEqual({ all: ['a', 'b'], 'pl-1': ['c'], roto: ['a'] });
  });

  it('counts a repeated id once', () => {
    expect(parseQueueOrderStore(JSON.stringify({ all: ['a', 'b', 'a'] }))).toEqual({
      all: ['a', 'b'],
    });
  });
});

describe('serializeQueueOrderStore', () => {
  it('round-trips the map', () => {
    const store = { [LIBRARY_CONTAINER_ID]: ['a', 'b'], 'pl-1': ['c'] };
    expect(parseQueueOrderStore(serializeQueueOrderStore(store))).toEqual(store);
  });

  it('leaves empty containers out instead of saving an empty order', () => {
    expect(serializeQueueOrderStore({ all: ['a'], 'pl-1': [] })).toBe(
      JSON.stringify({ all: ['a'] })
    );
  });
});

describe('readQueueOrder', () => {
  const store = { all: ['a', 'b'], 'pl-1': ['c'] };

  it('returns the order of the container that owns it', () => {
    expect(readQueueOrder(store, 'all')).toEqual({ containerId: 'all', trackIds: ['a', 'b'] });
  });

  it('returns null for a container without an order', () => {
    expect(readQueueOrder(store, 'pl-2')).toBeNull();
    expect(readQueueOrder({ all: [] }, 'all')).toBeNull();
  });

  it('returns a copy, so a caller cannot edit the store through it', () => {
    const order = readQueueOrder(store, 'all');
    order?.trackIds.push('z');
    expect(store.all).toEqual(['a', 'b']);
  });
});

describe('writeQueueOrder', () => {
  it('adds the order of a container that did not have one', () => {
    expect(writeQueueOrder({}, 'pl-1', ['a'])).toEqual({ 'pl-1': ['a'] });
  });

  it('replaces one container and leaves the others untouched', () => {
    const store = { all: ['a', 'b'], 'pl-1': ['c'] };
    const next = writeQueueOrder(store, 'pl-1', ['c', 'd']);

    expect(next).toEqual({ all: ['a', 'b'], 'pl-1': ['c', 'd'] });
    expect(store).toEqual({ all: ['a', 'b'], 'pl-1': ['c'] });
  });

  it('removes the entry when the order ends up empty', () => {
    const next = writeQueueOrder({ all: ['a'], 'pl-1': ['c'] }, 'pl-1', []);
    expect(next).toEqual({ all: ['a'] });
    expect(parseQueueOrderStore(serializeQueueOrderStore(next))).toEqual({ all: ['a'] });
  });
});

describe('reconcileQueueOrder', () => {
  const container = ['a', 'b', 'c'];

  it('applies the manual order when nothing changed', () => {
    expect(
      reconcileQueueOrder({ orderedIds: ['c', 'a', 'b'], containerIds: container })
    ).toEqual(['c', 'a', 'b']);
  });

  it('appends tracks the container gained at the end, in container order', () => {
    expect(
      reconcileQueueOrder({
        orderedIds: ['c', 'a'],
        containerIds: ['a', 'b', 'c', 'd', 'e'],
        knownIds: ['a', 'b', 'c', 'd', 'e'],
      })
    ).toEqual(['c', 'a', 'b', 'd', 'e']);
  });

  it('drops tracks the library no longer has', () => {
    expect(
      reconcileQueueOrder({
        orderedIds: ['c', 'b', 'a'],
        containerIds: ['a', 'c'],
        knownIds: ['a', 'c'],
      })
    ).toEqual(['c', 'a']);
  });

  it('drops duplicated ids from a hand-edited order', () => {
    expect(
      reconcileQueueOrder({ orderedIds: ['b', 'a', 'b'], containerIds: container })
    ).toEqual(['b', 'a', 'c']);
  });

  it('falls back to the container order when the saved order shares nothing', () => {
    expect(
      reconcileQueueOrder({
        orderedIds: ['x', 'y'],
        containerIds: container,
        knownIds: container,
      })
    ).toEqual(container);
  });

  it('keeps an old track that still exists but left the container', () => {
    // "Play next" pulled it in from elsewhere in the library; the playlist no
    // longer lists it, but the queue the listener built still plays it.
    expect(
      reconcileQueueOrder({
        orderedIds: ['c', 'z', 'a'],
        containerIds: ['a', 'b', 'c'],
        knownIds: ['a', 'b', 'c', 'z'],
      })
    ).toEqual(['c', 'z', 'a', 'b']);
  });

  it('drops ids the library does not know at all', () => {
    expect(
      reconcileQueueOrder({
        orderedIds: ['fantasma', 'b'],
        containerIds: container,
        knownIds: container,
      })
    ).toEqual(['b', 'a', 'c']);
  });

  it('leaves an empty order as the container order', () => {
    expect(reconcileQueueOrder({ orderedIds: [], containerIds: container })).toEqual(container);
  });

  it('does not mutate its inputs', () => {
    const orderedIds = ['c', 'a'];
    const containerIds = ['a', 'b', 'c'];
    reconcileQueueOrder({ orderedIds, containerIds });
    expect(orderedIds).toEqual(['c', 'a']);
    expect(containerIds).toEqual(['a', 'b', 'c']);
  });
});
