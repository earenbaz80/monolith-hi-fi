// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTrackCacheKey,
  isGenericAlbum,
  isGenericArtist,
  sanitizeSearchText,
  searchOnlineCoverArt,
} from '../src/services/mediaLookup';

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
});

describe('buildTrackCacheKey', () => {
  it('normalizes artist and title', () => {
    expect(buildTrackCacheKey('Kenji Sato', 'Tokyo Overcast (Official)')).toBe(
      'kenji sato::tokyo overcast'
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
