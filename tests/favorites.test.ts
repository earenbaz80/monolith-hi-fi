import { describe, expect, it } from 'vitest';
import { parseFavoriteIds, toggleFavoriteId } from '../src/utils/favorites';

describe('parseFavoriteIds', () => {
  it('reads a stored list', () => {
    expect(parseFavoriteIds('["trk-01","trk-03"]')).toEqual(['trk-01', 'trk-03']);
  });

  it('degrades to an empty list for anything that is not a list of ids', () => {
    expect(parseFavoriteIds(null)).toEqual([]);
    expect(parseFavoriteIds(undefined)).toEqual([]);
    expect(parseFavoriteIds('')).toEqual([]);
    expect(parseFavoriteIds('not json')).toEqual([]);
    expect(parseFavoriteIds('{"a":1}')).toEqual([]);
    expect(parseFavoriteIds('[1,true,{}]')).toEqual([]);
  });

  it('drops blanks and duplicates but keeps the order', () => {
    expect(parseFavoriteIds('["b","","a","b","  "]')).toEqual(['b', 'a']);
  });
});

describe('toggleFavoriteId', () => {
  it('appends a new id at the end', () => {
    expect(toggleFavoriteId(['a'], 'b')).toEqual(['a', 'b']);
  });

  it('removes an id that is already there', () => {
    expect(toggleFavoriteId(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });

  it('leaves the list alone for an empty id', () => {
    expect(toggleFavoriteId(['a'], '')).toEqual(['a']);
  });

  it('never mutates the list it was given', () => {
    const ids = ['a'];
    toggleFavoriteId(ids, 'b');
    expect(ids).toEqual(['a']);
  });
});
