import { describe, expect, it } from 'vitest';
import type { Track } from '../src/types/audio';
import {
  coverRepairPatch,
  missingArtResult,
  readPicture,
  showsWrongCover,
} from '../src/utils/coverRepair';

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

  it('keeps the choice of a download from before the origin was stored', () => {
    // The download replaced a picture the row already showed: the listener did it.
    expect(
      showsWrongCover(
        fileTrack({
          coverSource: 'online',
          localCoverKey: 'down',
          coverUndo: { key: 'before', remoteUrl: 'https://img.example/before.jpg', source: 'online' },
        })
      )
    ).toBe(false);
  });

  it('still repairs a download from before the origin that filled a hole', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', localCoverKey: 'down', coverUndo: {} })
      )
    ).toBe(true);
  });

  it('trusts the stored origin when the row has one', () => {
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', coverOrigin: 'auto', coverUndo: { key: 'before' } })
      )
    ).toBe(true);
    expect(
      showsWrongCover(
        fileTrack({ coverSource: 'online', coverOrigin: 'user', coverUndo: {} })
      )
    ).toBe(false);
  });
});

describe('readPicture', () => {
  it('answers with the picture the file carries', async () => {
    const blob = new Blob(['art'], { type: 'image/jpeg' });
    await expect(readPicture(async () => blob)).resolves.toEqual({ status: 'art', blob });
  });

  it('answers "none" for a file that was read and has no picture', async () => {
    await expect(readPicture(async () => null)).resolves.toEqual({ status: 'none' });
  });

  it('keeps a failed read apart from an empty file', async () => {
    await expect(
      readPicture(async () => {
        throw new Error('unreadable');
      })
    ).resolves.toEqual({ status: 'error' });
  });
});

describe('the repair pass retries a failed read', () => {
  it('settles a file that was read and carries no picture', () => {
    expect(missingArtResult([{ status: 'none' }])).toBe('no-art');
    expect(coverRepairPatch('no-art')).toEqual({ coverChecked: true });
  });

  it('does not settle a file that could not be read', () => {
    expect(missingArtResult([{ status: 'error' }])).toBe('read-error');
    expect(coverRepairPatch('read-error')).toBeNull();
  });

  it('does not settle the row when any file of its record failed', () => {
    expect(missingArtResult([{ status: 'none' }, { status: 'error' }])).toBe('read-error');
  });

  it('leaves every other answer unsettled', () => {
    expect(coverRepairPatch('nothing')).toBeNull();
    expect(coverRepairPatch(undefined)).toBeNull();
  });
});

describe('a downloaded row whose file has no picture', () => {
  const row = fileTrack({
    coverSource: 'online',
    coverOrigin: 'auto',
    coverUrl: 'https://img.example/a.jpg',
    localCoverKey: 'downloaded',
    coverChecked: false,
  });

  it('settles the row as checked and leaves the cover as it is', async () => {
    expect(showsWrongCover(row)).toBe(true);
    const result = missingArtResult([await readPicture(async () => null)]);
    const patch = coverRepairPatch(result);

    expect(patch).toEqual({ coverChecked: true });
    // The pass writes the check alone: no field of the picture is in the patch.
    expect(Object.keys(patch ?? {})).toEqual(['coverChecked']);

    const after = { ...row, ...patch };
    expect(after.coverUrl).toBe('https://img.example/a.jpg');
    expect(after.localCoverKey).toBe('downloaded');
    expect(after.coverSource).toBe('online');
    expect(after.coverOrigin).toBe('auto');
  });

  it('does not settle the row when its file could not be read', async () => {
    const failed = await readPicture(async () => {
      throw new Error('unreadable');
    });
    expect(coverRepairPatch(missingArtResult([failed]))).toBeNull();
  });
});
