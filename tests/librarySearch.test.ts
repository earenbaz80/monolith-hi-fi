import { describe, expect, it } from 'vitest';
import {
  LIBRARY_QUICK_FILTERS,
  filterLibraryTracks,
  filterTracksByAlbum,
  matchesLibraryQuery,
  matchesQuickFilters,
  normalizeSearchText,
  trackFileName,
  type SearchableTrack,
} from '../src/services/librarySearch';

function track(overrides: Partial<SearchableTrack> = {}): SearchableTrack {
  return {
    id: 'trk-01',
    title: 'Tema',
    artist: 'Artista',
    album: 'Disco',
    notes: '',
    ...overrides,
  };
}

describe('trackFileName', () => {
  it('prefers the stored name', () => {
    expect(trackFileName(track({ fileName: '01 tema.flac', relativePath: 'Album/otro.flac' }))).toBe(
      '01 tema.flac'
    );
  });

  it('falls back to the last segment of the relative path', () => {
    expect(trackFileName(track({ relativePath: 'Album/1999/01 tema.flac' }))).toBe('01 tema.flac');
    expect(trackFileName(track({ relativePath: 'Album\\01 tema.flac' }))).toBe('01 tema.flac');
  });

  it('reads the name older records kept in the note', () => {
    expect(
      trackFileName(track({ notes: 'Archivo local importado (02 - otra.wav). Procesado...' }))
    ).toBe('02 - otra.wav');
  });

  it('returns an empty string when nothing identifies the file', () => {
    expect(trackFileName(track())).toBe('');
  });
});

describe('normalizeSearchText', () => {
  it('drops case and diacritics', () => {
    expect(normalizeSearchText('Álbum Niño')).toBe('album nino');
  });
});

describe('matchesLibraryQuery', () => {
  it('matches everything with an empty query', () => {
    expect(matchesLibraryQuery(track(), '')).toBe(true);
    expect(matchesLibraryQuery(track(), '   ')).toBe(true);
  });

  it('still matches title, artist and album', () => {
    expect(matchesLibraryQuery(track({ artist: 'Niño' }), 'nino')).toBe(true);
  });

  it('matches the file name of the source', () => {
    expect(
      matchesLibraryQuery(track({ fileName: '07 - Luz de neón.flac' }), 'luz de neon')
    ).toBe(true);
  });

  it('matches a folder of the relative path', () => {
    expect(
      matchesLibraryQuery(track({ relativePath: 'Discografía/1999/01 tema.flac' }), 'discografia')
    ).toBe(true);
  });

  it('does not match text the library invented for the row', () => {
    expect(
      matchesLibraryQuery(track({ notes: 'Procesado en tiempo real a través de la cadena' }), 'tiempo')
    ).toBe(false);
  });
});

describe('matchesQuickFilters', () => {
  it('treats an empty filter list as no filter', () => {
    expect(matchesQuickFilters(track(), [])).toBe(true);
  });

  it('keeps only the missing tracks', () => {
    expect(matchesQuickFilters(track({ sourceMissing: true }), ['missing'])).toBe(true);
    expect(matchesQuickFilters(track(), ['missing'])).toBe(false);
  });

  it('keeps only the tracks without cover', () => {
    expect(matchesQuickFilters(track(), ['noCover'])).toBe(true);
    expect(matchesQuickFilters(track({ coverUrl: 'blob:x' }), ['noCover'])).toBe(false);
  });

  it('counts the synced lyrics as lyrics', () => {
    expect(matchesQuickFilters(track({ syncedLyrics: '[00:01.00] hola' }), ['noLyrics'])).toBe(
      false
    );
    expect(matchesQuickFilters(track({ lyrics: 'hola' }), ['noLyrics'])).toBe(false);
    expect(matchesQuickFilters(track(), ['noLyrics'])).toBe(true);
  });

  it('matches the favourites by id, and nothing without the list', () => {
    const favourites = new Set(['trk-01']);
    expect(matchesQuickFilters(track({ id: 'trk-01' }), ['favorite'], favourites)).toBe(true);
    expect(matchesQuickFilters(track({ id: 'trk-02' }), ['favorite'], favourites)).toBe(false);
    expect(matchesQuickFilters(track({ id: 'trk-01' }), ['favorite'])).toBe(false);
  });

  it('requires every active filter to hold', () => {
    const missingWithoutCover = track({ sourceMissing: true });
    expect(matchesQuickFilters(missingWithoutCover, ['missing', 'noCover'])).toBe(true);
    expect(matchesQuickFilters(track({ coverUrl: 'blob:x' }), ['missing', 'noCover'])).toBe(false);
  });
});

describe('filterLibraryTracks', () => {
  const tracks = [
    track({ id: 'trk-a', title: 'Uno', fileName: '01 uno.flac', relativePath: 'Album A/01 uno.flac' }),
    track({
      id: 'trk-b',
      title: 'Dos',
      fileName: '02 dos.flac',
      relativePath: 'Album B/02 dos.flac',
      sourceMissing: true,
      coverUrl: 'blob:cover',
    }),
    track({ id: 'trk-c', title: 'Tres', fileName: '03 tres.flac', lyrics: 'letra' }),
  ];

  it('combines the text with the filters', () => {
    expect(filterLibraryTracks(tracks, 'album b', []).map((t) => t.title)).toEqual(['Dos']);
    expect(filterLibraryTracks(tracks, '', ['missing']).map((t) => t.title)).toEqual(['Dos']);
    expect(filterLibraryTracks(tracks, 'tres', ['missing'])).toEqual([]);
  });

  it('narrows the list to the favourited ids', () => {
    const favourites = new Set([tracks[0].id, tracks[2].id]);
    expect(filterLibraryTracks(tracks, '', ['favorite'], favourites).map((t) => t.title)).toEqual([
      'Uno',
      'Tres',
    ]);
    expect(filterLibraryTracks(tracks, 'tres', ['favorite'], favourites).map((t) => t.title)).toEqual([
      'Tres',
    ]);
    expect(filterLibraryTracks(tracks, '', ['favorite'], new Set())).toEqual([]);
  });

  it('exposes the filter set the UI renders', () => {
    expect(LIBRARY_QUICK_FILTERS).toEqual(['missing', 'noCover', 'noLyrics', 'favorite']);
  });
});

describe('filterTracksByAlbum', () => {
  const tracks = [
    track({ id: 'trk-a', album: 'Disco', artist: 'Artista' }),
    track({ id: 'trk-b', album: 'Disco', artist: 'Otro' }),
    track({ id: 'trk-c', album: 'Disco otro', artist: 'Artista' }),
  ];

  it('keeps the album of that artist, not of anyone else', () => {
    expect(
      filterTracksByAlbum(tracks, { album: 'Disco', artist: 'Artista' }).map((t) => t.id)
    ).toEqual(['trk-a']);
    expect(
      filterTracksByAlbum(tracks, { album: 'Disco', artist: 'Otro' }).map((t) => t.id)
    ).toEqual(['trk-b']);
  });

  it('matches the album exactly, so a longer name is another record', () => {
    expect(
      filterTracksByAlbum(tracks, { album: 'Disco otro', artist: 'Artista' }).map((t) => t.id)
    ).toEqual(['trk-c']);
  });

  it('hands back the whole list without a focus', () => {
    expect(filterTracksByAlbum(tracks, null)).toHaveLength(3);
  });
});
