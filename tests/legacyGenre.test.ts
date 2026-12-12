import { describe, expect, it } from 'vitest';
import { LEGACY_LOCAL_GENRE, keepPendingGenre } from '../src/utils/legacyGenre';

describe('keepPendingGenre', () => {
  const waiting = { genre: LEGACY_LOCAL_GENRE };

  it('keeps the marker when an edit carries no genre', () => {
    expect(keepPendingGenre(waiting, { title: 'OTRA COSA' }, false)).toEqual({
      title: 'OTRA COSA',
      genre: LEGACY_LOCAL_GENRE,
      tagStatus: 0,
    });
  });

  it('keeps the marker when the edit writes an empty genre', () => {
    expect(keepPendingGenre(waiting, { genre: '  ', tagStatus: 1 }, false)).toEqual({
      genre: LEGACY_LOCAL_GENRE,
      tagStatus: 0,
    });
  });

  it('lets a read settle the row, even with no genre', () => {
    expect(keepPendingGenre(waiting, { genre: '', tagStatus: 1 }, true)).toEqual({
      genre: '',
      tagStatus: 1,
    });
  });

  it('takes the genre an edit names', () => {
    expect(keepPendingGenre(waiting, { genre: 'Pop' }, false)).toEqual({ genre: 'Pop' });
  });

  it('leaves rows that do not wait alone', () => {
    expect(keepPendingGenre({ genre: 'Rock' }, { title: 'X' }, false)).toEqual({ title: 'X' });
  });
});
