import { describe, expect, it } from 'vitest';
import {
  LIBRARY_VIEWS,
  groupTracksByAlbum,
  groupTracksByArtist,
  groupTracksByFolder,
  groupTracksByGenre,
} from '../src/utils/libraryGroups';

interface GroupableTrack {
  id: string;
  artist: string;
  album: string;
  albumArtist?: string;
  genre: string;
  coverUrl?: string;
  relativePath?: string;
}

function track(overrides: Partial<GroupableTrack> = {}): GroupableTrack {
  return {
    id: 'trk-01',
    artist: 'Artista',
    album: 'Disco',
    genre: 'Ambient',
    ...overrides,
  };
}

describe('LIBRARY_VIEWS', () => {
  it('offers the songs list and the grouped views', () => {
    expect(LIBRARY_VIEWS).toEqual(['songs', 'albums', 'artists', 'genres', 'folders']);
  });
});

describe('groupTracksByAlbum', () => {
  it('keeps albums of different artists apart', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Disco', artist: 'Uno' }),
      track({ id: 'b', album: 'Disco', artist: 'Dos' }),
    ]);
    expect(groups.map((group) => group.trackIds)).toEqual([['b'], ['a']]);
  });

  it('takes the first art it finds, from any track of the record', () => {
    const [group] = groupTracksByAlbum([
      track({ id: 'a' }),
      track({ id: 'b', coverUrl: 'blob:art' }),
    ]);
    expect(group.trackIds).toEqual(['a', 'b']);
    expect(group.coverUrl).toBe('blob:art');
  });

  it('sorts by album name with numbers in order', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Vol 10' }),
      track({ id: 'b', album: 'Vol 2' }),
    ]);
    expect(groups.map((group) => group.name)).toEqual(['Vol 2', 'Vol 10']);
  });

  it('keeps an untagged album as a group with an empty name', () => {
    const [group] = groupTracksByAlbum([track({ album: '' })]);
    expect(group.name).toBe('');
    expect(group.artist).toBe('Artista');
  });

  it('keeps a compilation on one card through its album artist', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Grandes Éxitos', artist: 'Uno', albumArtist: 'Varios' }),
      track({ id: 'b', album: 'Grandes Éxitos', artist: 'Dos', albumArtist: 'Varios' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].trackIds).toEqual(['a', 'b']);
    expect(groups[0].artist).toBe('Varios');
  });

  it('keeps a compilation on one card through its folder when the tag is missing', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Grandes Éxitos', artist: 'Uno', relativePath: 'Grandes/a.mp3' }),
      track({ id: 'b', album: 'Grandes Éxitos', artist: 'Dos', relativePath: 'Grandes/b.mp3' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].artist).toBe('');
    expect(groups[0].variousArtists).toBe(true);
  });

  it('keeps a compilation folder on one card when each track names another album artist', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Grandes Éxitos', artist: 'Uno', albumArtist: 'Uno', relativePath: 'Grandes/a.mp3' }),
      track({ id: 'b', album: 'Grandes Éxitos', artist: 'Dos', albumArtist: 'Dos', relativePath: 'Grandes/b.mp3' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].trackIds).toEqual(['a', 'b']);
    expect(groups[0].variousArtists).toBe(true);
  });

  it('joins a track without the tag to the one album artist its album names', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Grandes Éxitos', artist: 'Uno', albumArtist: 'Varios' }),
      track({ id: 'b', album: 'Grandes Éxitos', artist: 'Dos' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].artist).toBe('Varios');
    expect(groups[0].trackIds).toEqual(['a', 'b']);
  });

  it('does not call a record of one artist various artists', () => {
    const [group] = groupTracksByAlbum([
      track({ id: 'a', album: 'Disco', artist: 'Uno' }),
      track({ id: 'b', album: 'Disco', artist: 'Uno' }),
    ]);
    expect(group.artist).toBe('Uno');
    expect(group.variousArtists).toBe(false);
  });

  it('does not merge the same album from two folders without an album artist', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Disco', relativePath: 'Uno/a.mp3' }),
      track({ id: 'b', album: 'Disco', relativePath: 'Dos/b.mp3' }),
    ]);
    expect(groups).toHaveLength(2);
  });

  it('lets the album artist join two folders of the same record', () => {
    const groups = groupTracksByAlbum([
      track({ id: 'a', album: 'Disco', albumArtist: 'Varios', relativePath: 'Uno/a.mp3' }),
      track({ id: 'b', album: 'Disco', albumArtist: 'Varios', relativePath: 'Dos/b.mp3' }),
    ]);
    expect(groups).toHaveLength(1);
  });
});

describe('groupTracksByArtist', () => {
  it('merges the albums of one artist', () => {
    const groups = groupTracksByArtist([
      track({ id: 'a', artist: 'Uno', album: 'Primero' }),
      track({ id: 'b', artist: 'uno', album: 'Segundo' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].trackIds).toEqual(['a', 'b']);
  });
});

describe('groupTracksByGenre', () => {
  it('merges the same tag whatever its case', () => {
    const groups = groupTracksByGenre([
      track({ id: 'a', genre: 'Rock' }),
      track({ id: 'b', genre: 'rock' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].trackIds).toEqual(['a', 'b']);
  });

  it('counts the songs of each genre and sorts by name', () => {
    const groups = groupTracksByGenre([
      track({ id: 'a', genre: 'Jazz' }),
      track({ id: 'b', genre: 'Ambient' }),
      track({ id: 'c', genre: 'Ambient' }),
    ]);
    expect(groups.map((group) => [group.name, group.trackIds.length])).toEqual([
      ['Ambient', 2],
      ['Jazz', 1],
    ]);
  });

  it('uses the cover of the first track, not of a later one', () => {
    const [without] = groupTracksByGenre([
      track({ id: 'a', genre: 'Rock' }),
      track({ id: 'b', genre: 'Rock', coverUrl: 'blob:segunda' }),
    ]);
    expect(without.coverUrl).toBeUndefined();

    const [withArt] = groupTracksByGenre([
      track({ id: 'c', genre: 'Rock', coverUrl: 'blob:primera' }),
      track({ id: 'd', genre: 'Rock', coverUrl: 'blob:segunda' }),
    ]);
    expect(withArt.coverUrl).toBe('blob:primera');
  });

  it('keeps an untagged genre as a group with an empty name', () => {
    const [group] = groupTracksByGenre([track({ genre: '' })]);
    expect(group.name).toBe('');
  });
});

describe('groupTracksByFolder', () => {
  it('groups by folder with either slash style', () => {
    const groups = groupTracksByFolder([
      track({ id: 'a', relativePath: 'Discos/1999/01 tema.flac' }),
      track({ id: 'b', relativePath: 'Discos\\1999\\02 tema.flac' }),
      track({ id: 'c', relativePath: 'Jazz/01 tema.flac' }),
    ]);
    expect(groups.map((group) => [group.name, group.trackIds.length])).toEqual([
      ['Discos/1999', 2],
      ['Jazz', 1],
    ]);
  });

  it('keeps the files without a folder together', () => {
    const groups = groupTracksByFolder([
      track({ id: 'a', relativePath: '01 tema.flac' }),
      track({ id: 'b' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('');
    expect(groups[0].trackIds).toEqual(['a', 'b']);
  });
});

