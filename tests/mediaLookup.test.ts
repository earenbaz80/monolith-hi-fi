import { describe, expect, it } from 'vitest';
import {
  buildTrackCacheKey,
  isGenericAlbum,
  isGenericArtist,
  sanitizeSearchText,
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
