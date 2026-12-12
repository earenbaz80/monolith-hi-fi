import { describe, expect, it } from 'vitest';
import { coverRecordArtist, isSameCoverRecord } from '../src/utils/coverRecord';

const track = (overrides: Partial<{ album: string; artist: string; albumArtist?: string }> = {}) => ({
  album: 'Grandes Éxitos',
  artist: 'Artista A',
  ...overrides,
});

describe('coverRecordArtist', () => {
  it('prefers the album artist over the track artist', () => {
    expect(coverRecordArtist(track({ albumArtist: 'La Banda' }))).toBe('la banda');
    expect(coverRecordArtist(track())).toBe('artista a');
  });
});

describe('isSameCoverRecord', () => {
  it('keeps two artists of one compilation apart', () => {
    expect(isSameCoverRecord(track(), track({ artist: 'Artista B' }))).toBe(false);
  });

  it('joins the tracks of a record through its album artist', () => {
    expect(
      isSameCoverRecord(
        track({ artist: 'Artista A', albumArtist: 'La Banda' }),
        track({ artist: 'Artista B', albumArtist: 'La Banda' })
      )
    ).toBe(true);
  });

  it('ignores a generic album artist in any language', () => {
    expect(coverRecordArtist(track({ albumArtist: 'Varios' }))).toBe('artista a');
    expect(coverRecordArtist(track({ albumArtist: 'Vários Artistas' }))).toBe('artista a');
    expect(coverRecordArtist(track({ albumArtist: 'Verschiedene Interpreten' }))).toBe('artista a');
  });

  it('ignores a generic album artist, so a compilation stays per artist', () => {
    expect(coverRecordArtist(track({ albumArtist: 'Various Artists' }))).toBe('artista a');
    expect(
      isSameCoverRecord(
        track({ artist: 'Artista A', albumArtist: 'Various Artists' }),
        track({ artist: 'Artista B', albumArtist: 'Various Artists' })
      )
    ).toBe(false);
  });

  it('joins the tracks of one artist on one album', () => {
    expect(isSameCoverRecord(track(), track({ artist: 'Artista A' }))).toBe(true);
  });

  it('ignores case and surrounding spaces', () => {
    expect(
      isSameCoverRecord(
        track({ album: ' grandes éxitos ', artist: 'ARTISTA A' }),
        track({ album: 'Grandes Éxitos', artist: 'Artista A' })
      )
    ).toBe(true);
  });

  it('keeps two albums of one artist apart', () => {
    expect(isSameCoverRecord(track(), track({ album: 'Otro Disco' }))).toBe(false);
  });
});
