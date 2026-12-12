import { describe, expect, it } from 'vitest';
import type { Track } from '../src/types/audio';
import { showsWrongCover } from '../src/utils/coverRepair';

function fileTrack(fields: Partial<Track> = {}): Track {
  return {
    id: 't1',
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    duration: 180,
    sourceType: 'file',
    ...fields,
  } as Track;
}

describe('showsWrongCover', () => {
  it('candidates a downloaded picture whose file was never compared', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', coverUrl: 'https://img.example/a.jpg' })
      )
    ).toBe(true);
  });

  it('flags a downloaded picture that differs from the one inside the file', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', localCoverKey: 'down', artKey: 'inside' })
      )
    ).toBe(true);
  });

  it('leaves a row alone when both pictures are the same', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', localCoverKey: 'same', artKey: 'same' })
      )
    ).toBe(false);
  });

  it('never undoes a picture the listener chose', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', coverOrigin: 'user', artKey: 'inside' })
      )
    ).toBe(false);
  });

  it('never reads a file twice when it had no picture', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', coverChecked: true, artKey: 'inside' })
      )
    ).toBe(false);
  });

  it('leaves a picture that came from the file alone', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'local', localCoverKey: 'inside', artKey: 'inside' })
      )
    ).toBe(false);
  });

  it('never touches a track that is not a library file', () => {
    expect(
      showsWrongCover(
        fileTrack({ sourceType: 'synth', coverSource: 'online' })
      )
    ).toBe(false);
  });
});
