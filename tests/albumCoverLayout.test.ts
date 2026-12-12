import { describe, expect, it } from 'vitest';
import {
  decideAlbumCoverLayout,
  dominantFolder,
  folderOf,
  isSameAlbum,
  type AlbumCoverEvidence,
} from '../src/utils/albumCoverLayout';

const track = (overrides: Partial<AlbumCoverEvidence> = {}): AlbumCoverEvidence => ({
  artist: 'Artista A',
  albumArtist: 'Various Artists',
  root: 'folder-1',
  folder: 'Back to the 90s',
  ...overrides,
});

describe('folderOf', () => {
  it('returns the folder of a relative path', () => {
    expect(folderOf('Back to the 90s/01 - Cotton Eye Joe.mp3')).toBe('Back to the 90s');
    expect(folderOf('CD1/Sub/02.mp3')).toBe('CD1/Sub');
  });

  it('reads a Windows separator the same way', () => {
    expect(folderOf('Back to the 90s\\01.mp3')).toBe('Back to the 90s');
  });

  it('returns nothing for a file at the root or with no path', () => {
    expect(folderOf('01.mp3')).toBeUndefined();
    expect(folderOf(undefined)).toBeUndefined();
    expect(folderOf('/01.mp3')).toBeUndefined();
  });
});

describe('dominantFolder', () => {
  it('finds the release that holds three discs', () => {
    const dominant = dominantFolder([
      track({ folder: 'Release/CD1' }),
      track({ folder: 'Release/CD2' }),
      track({ folder: 'Release/CD3' }),
      track({ folder: 'Various Artist' }),
    ]);
    expect(dominant?.folder).toBe('release');
    expect(dominant?.members).toHaveLength(3);
  });

  it('returns nothing when every file sits in its own folder', () => {
    expect(dominantFolder([track({ folder: 'A' }), track({ folder: 'B' })])).toBeUndefined();
  });

  it('returns nothing for a single file, which cannot be a majority', () => {
    expect(dominantFolder([track({ folder: 'Release' })])).toBeUndefined();
  });
});

describe('isSameAlbum', () => {
  it('ignores case and padding', () => {
    expect(isSameAlbum({ album: ' Back to the 90s ' }, { album: 'back to the 90s' })).toBe(true);
    expect(isSameAlbum({ album: 'Uno' }, { album: 'Dos' })).toBe(false);
  });
});

describe('decideAlbumCoverLayout', () => {
  it('calls an album with one owner a disc', () => {
    expect(
      decideAlbumCoverLayout([
        track({ albumArtist: 'La Banda', artist: 'La Banda', folder: 'One', artKey: 'a' }),
        track({ albumArtist: 'La Banda', artist: 'La Banda', folder: 'Two', artKey: 'b' }),
      ])
    ).toBe('disc');
  });

  it('calls a compilation in one folder a disc', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', artKey: 'cover-1' }),
        track({ artist: 'Kelly', artKey: 'cover-1' }),
      ])
    ).toBe('disc');
  });

  it('calls a release split into CD1 and CD2 a disc', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', folder: 'Back to the 90s/CD1' }),
        track({ artist: 'Kelly', folder: 'Back to the 90s/CD2' }),
      ])
    ).toBe('disc');
  });

  it('ignores a stray file in another folder', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', folder: 'Back to the 90s/CD1', artKey: 'cover-1' }),
        track({ artist: 'Kelly', folder: 'Back to the 90s/CD2', artKey: 'cover-1' }),
        track({ artist: 'Nina Simone', folder: 'Various Artist', artKey: 'cover-2' }),
      ])
    ).toBe('disc');
  });

  it('calls a three-CD release with stray copies a disc', () => {
    const entries: AlbumCoverEvidence[] = [];
    for (const cd of ['CD1', 'CD2', 'CD3']) {
      for (let copy = 0; copy < 19; copy += 1) {
        entries.push(
          track({
            artist: `Artist ${cd}-${copy}`,
            folder: `Back to the 90s Nr.1 Hits der 90er/${cd}`,
            artKey: 'cover-1',
          })
        );
      }
    }
    entries.push(track({ artist: 'Nina Simone', folder: 'Various Artist', artKey: 'cover-2' }));
    entries.push(track({ artist: 'Other', folder: 'Various Artist', root: 'folder-2' }));

    expect(decideAlbumCoverLayout(entries)).toBe('disc');
  });

  it('trusts the folder while most pictures are still unread', () => {
    const entries = Array.from({ length: 40 }, (_, index) =>
      track({ artist: `Artist ${index}`, artKey: index === 0 ? 'cover-1' : undefined })
    );
    expect(decideAlbumCoverLayout(entries)).toBe('disc');
  });

  it('keeps one record per artist when each artist kept its own rip', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', folder: 'Back to the 90s/A', artKey: 'cover-1' }),
        track({ artist: 'Kelly', folder: 'Back to the 90s/A', artKey: 'cover-1' }),
        track({ artist: 'Matthias Reim', folder: 'Back to the 90s/B', artKey: 'cover-2' }),
        track({ artist: 'Haddaway', folder: 'Back to the 90s/B', artKey: 'cover-2' }),
      ])
    ).toBe('per-artist');
  });

  it('keeps one record per artist when two pictures split the album in half', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'A', artKey: 'cover-1' }),
        track({ artist: 'B', artKey: 'cover-2' }),
      ])
    ).toBe('per-artist');
  });

  it('keeps one record per artist when the files sit in unrelated folders', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', folder: 'Rednex', artKey: 'cover-1' }),
        track({ artist: 'Kelly', folder: 'Kelly', artKey: 'cover-1' }),
      ])
    ).toBe('per-artist');
  });

  it('keeps one record per artist when each root holds its own copy', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', root: 'folder-1' }),
        track({ artist: 'Kelly', root: 'folder-2' }),
      ])
    ).toBe('per-artist');
  });

  it('keeps one record per artist when the files only share the root', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', folder: '' }),
        track({ artist: 'Kelly', folder: '' }),
      ])
    ).toBe('per-artist');
  });

  it('keeps one record per artist when a folder is unknown', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'Rednex', folder: undefined }),
        track({ artist: 'Kelly', folder: undefined }),
      ])
    ).toBe('per-artist');
  });

  it('needs at least two files before it trusts a disc', () => {
    expect(decideAlbumCoverLayout([])).toBe('per-artist');
    expect(decideAlbumCoverLayout([track()])).toBe('per-artist');
  });

  it('ignores a generic album artist in every language', () => {
    expect(
      decideAlbumCoverLayout([
        track({ artist: 'A', albumArtist: 'Varios Artistas' }),
        track({ artist: 'B', albumArtist: 'Verschiedene Interpreten' }),
      ])
    ).toBe('disc');
  });
});
