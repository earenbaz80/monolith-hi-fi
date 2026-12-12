import { describe, expect, it } from 'vitest';
import {
  LEGACY_LOCAL_GENRE,
  keepPendingGenre,
  keepPendingGenreRow,
} from '../src/utils/legacyGenre';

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

describe('keepPendingGenreRow', () => {
  const waitingRow = {
    id: 'local-1',
    addedAt: 1,
    track: { id: 'local-1', title: 'VIEJO', genre: LEGACY_LOCAL_GENRE, tagStatus: 0 as const },
  };

  it('keeps the marker when a saved track replaces a waiting row', () => {
    const saved = {
      id: 'local-1',
      addedAt: 2,
      track: { id: 'local-1', title: 'NUEVO', genre: '', tagStatus: 1 as const },
    };
    expect(keepPendingGenreRow(waitingRow, saved)).toEqual({
      id: 'local-1',
      addedAt: 2,
      track: { id: 'local-1', title: 'NUEVO', genre: LEGACY_LOCAL_GENRE, tagStatus: 0 },
    });
  });

  it('keeps the marker when a restored backup brings the row back empty', () => {
    const restored = {
      id: 'local-1',
      addedAt: 3,
      track: { id: 'local-1', title: 'VIEJO', genre: '', tagStatus: 1 as const, sourceMissing: true },
    };
    expect(keepPendingGenreRow(waitingRow, restored).track).toEqual({
      id: 'local-1',
      title: 'VIEJO',
      sourceMissing: true,
      genre: LEGACY_LOCAL_GENRE,
      tagStatus: 0,
    });
  });

  it('takes the genre the incoming row names', () => {
    const settled = {
      id: 'local-1',
      addedAt: 4,
      track: { id: 'local-1', title: 'NUEVO', genre: 'Pop', tagStatus: 1 as const },
    };
    expect(keepPendingGenreRow(waitingRow, settled)).toEqual(settled);
  });

  it('leaves a row that is not waiting alone', () => {
    const busy = {
      id: 'local-2',
      addedAt: 1,
      track: { id: 'local-2', genre: 'Rock', tagStatus: 1 as const },
    };
    const incoming = { id: 'local-2', addedAt: 5, track: { id: 'local-2', genre: '' } };
    expect(keepPendingGenreRow(busy, incoming)).toBe(incoming);
  });

  it('writes a row the library does not have as it is', () => {
    const incoming = { id: 'local-3', addedAt: 6, track: { id: 'local-3', genre: '' } };
    expect(keepPendingGenreRow(undefined, incoming)).toBe(incoming);
  });
});
