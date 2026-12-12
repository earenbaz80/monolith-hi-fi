// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTrackCacheKey,
  getCachedCover,
  sanitizeSearchText,
  saveCachedCover,
  searchOnlineCoverArt,
} from '../src/services/mediaLookup';
import { isGenericAlbum, isGenericArtist } from '../src/utils/genericNames';

describe('sanitizeSearchText', () => {
  it('strips bracketed and promotional suffixes', () => {
    expect(sanitizeSearchText('Signal Orange [Remastered]')).toBe('Signal Orange');
    expect(sanitizeSearchText('Tokyo Overcast (Official Video)')).toBe('Tokyo Overcast');
  });

  it('drops featured artists', () => {
    expect(sanitizeSearchText('Anodized Horizon feat. Someone')).toBe('Anodized Horizon');
  });

  it('collapses whitespace', () => {
    expect(sanitizeSearchText('  Spaced   Out  ')).toBe('Spaced Out');
  });
});

describe('isGenericArtist / isGenericAlbum', () => {
  it('detects placeholder metadata case-insensitively', () => {
    expect(isGenericArtist('ARCHIVO LOCAL')).toBe(true);
    expect(isGenericArtist('Unknown Artist')).toBe(true);
    expect(isGenericArtist('Kenji Sato')).toBe(false);
    expect(isGenericAlbum('MEMORIA ANDROID')).toBe(true);
    expect(isGenericAlbum('Cyber Autumn')).toBe(false);
  });

  it('detects the generic album artist in other languages', () => {
    expect(isGenericArtist('Vários Artistas')).toBe(true);
    expect(isGenericArtist('Verschiedene Interpreten')).toBe(true);
    expect(isGenericArtist('Artistes divers')).toBe(true);
    expect(isGenericArtist('Artisti vari')).toBe(true);
    expect(isGenericArtist('Разные исполнители')).toBe(true);
    expect(isGenericArtist('Various Artists')).toBe(true);
    expect(isGenericArtist('Björk')).toBe(false);
  });

  it('reads abbreviations and dots as the same name', () => {
    expect(isGenericArtist('V.A.')).toBe(true);
    expect(isGenericArtist(' V . A ')).toBe(true);
    expect(isGenericAlbum('Unknown Album')).toBe(true);
  });
});

describe('buildTrackCacheKey', () => {
  it('normalizes artist and title', () => {
    expect(buildTrackCacheKey('Kenji Sato', 'Tokyo Overcast (Official)')).toBe(
      'kenji sato::tokyo overcast'
    );
  });
});

describe('cover cache', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('does not answer one artist with another artist\'s album cover', () => {
    saveCachedCover('Artista A', 'Tema A', 'https://covers.test/a.jpg', 'Grandes Éxitos');
    expect(getCachedCover('Artista B', 'Tema B', 'Grandes Éxitos')).toBeUndefined();
    expect(getCachedCover('Artista A', 'Tema A', 'Grandes Éxitos')).toBe(
      'https://covers.test/a.jpg'
    );
  });

  it('does not share a compilation tagged Various Artists', () => {
    saveCachedCover('Artista A', 'Tema A', 'https://covers.test/a.jpg', 'Éxitos', 'Various Artists');
    expect(getCachedCover('Artista B', 'Tema B', 'Éxitos', 'Various Artists')).toBeUndefined();
  });

  it('shares the cover between tracks of one album artist', () => {
    saveCachedCover('Artista A', 'Tema A', 'https://covers.test/a.jpg', 'Disco', 'La Banda');
    expect(getCachedCover('Artista B', 'Tema B', 'Disco', 'La Banda')).toBe(
      'https://covers.test/a.jpg'
    );
  });
});

describe('searchOnlineCoverArt', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const artwork = (slug: string) => ({
    artworkUrl100: `https://itunes.example/${slug}/100x100bb.jpg`,
    collectionName: 'Album',
    artistName: 'Artist',
  });

  const respondWith = (results: unknown[]) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        url: 'https://itunes.example/search',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ results }),
      }) as unknown as Response)
    );
  };

  it('returns the first candidate when nothing is excluded', async () => {
    respondWith([artwork('wrong'), artwork('right')]);
    const result = await searchOnlineCoverArt({ title: 'Song', artist: 'Artist', album: 'Album' });
    expect(result?.coverUrl).toBe('https://itunes.example/wrong/600x600bb.jpg');
  });

  it('skips the cover being replaced and answers with the next one', async () => {
    respondWith([artwork('wrong'), artwork('right')]);
    const result = await searchOnlineCoverArt({
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
      excludeUrls: ['https://itunes.example/wrong/600x600bb.jpg'],
    });
    expect(result?.coverUrl).toBe('https://itunes.example/right/600x600bb.jpg');
  });

  it('searches the album under its album artist', async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL) =>
        ({
          ok: true,
          url: 'https://itunes.example/search',
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ results: [] }),
        }) as unknown as Response
    );
    vi.stubGlobal('fetch', fetchMock);
    await searchOnlineCoverArt({
      title: 'Tema',
      artist: 'Artista de la pista',
      album: 'Grandes Éxitos',
      albumArtist: 'La Banda',
    });
    const first = decodeURIComponent(String(fetchMock.mock.calls[0][0]));
    expect(first).toContain('La Banda Grandes Éxitos');
  });

  it('returns null when every candidate is the excluded one', async () => {
    respondWith([artwork('wrong')]);
    await expect(
      searchOnlineCoverArt({
        title: 'Song',
        artist: 'Artist',
        album: 'Album',
        excludeUrls: ['https://itunes.example/wrong/600x600bb.jpg'],
      })
    ).resolves.toBeNull();
  });
});
