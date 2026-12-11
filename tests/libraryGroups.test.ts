import { describe, expect, it } from 'vitest';
import {
  LIBRARY_VIEWS,
  groupTracksByAlbum,
  groupTracksByArtist,
  groupTracksByFolder,
  groupTracksByGenre,
  pendingCoverIds,
} from '../src/utils/libraryGroups';
import { buildDemoTracks } from '../src/data/demoTracks';

interface GroupableTrack {
  id: string;
  artist: string;
  album: string;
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

describe('pendingCoverIds', () => {
  // The demo library has one track per album, so the second member is the same
  // sample track: what the grid does with a record of several files is what
  // matters here.
  const [demo] = buildDemoTracks();
  const album = [
    { ...demo, id: 'demo-a', coverUrl: undefined },
    { ...demo, id: 'demo-b', coverUrl: undefined },
    { ...demo, id: 'demo-c', coverUrl: 'data:image/svg+xml,art' },
  ];
  const byId = new Map(album.map((item) => [item.id, item]));

  it('asks for every member without art, not only the first one', () => {
    expect(pendingCoverIds(groupTracksByAlbum(album), byId)).toEqual(['demo-a', 'demo-b']);
  });

  it('asks for nothing on a card whose members all have art', () => {
    const withArt = album.map((item) => ({ ...item, coverUrl: 'data:image/svg+xml,art' }));
    const map = new Map(withArt.map((item) => [item.id, item]));
    expect(pendingCoverIds(groupTracksByAlbum(withArt), map)).toEqual([]);
  });

  it('keeps the demo library quiet, because its sample covers are drawn', () => {
    const tracks = buildDemoTracks();
    const map = new Map(tracks.map((item) => [item.id, item]));
    expect(pendingCoverIds(groupTracksByAlbum(tracks), map)).toEqual([]);
  });
});
