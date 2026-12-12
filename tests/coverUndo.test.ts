import { describe, expect, it } from 'vitest';
import { coverFieldsFor, snapshotCover } from '../src/utils/coverUndo';

describe('snapshotCover', () => {
  it('keeps the content key of a stored picture', () => {
    expect(
      snapshotCover({ localCoverKey: 'abc', coverUrl: 'blob:xyz', coverSource: 'local' })
    ).toEqual({ key: 'abc', remoteUrl: undefined, source: 'local' });
  });

  it('never keeps a blob URL, which dies with the session', () => {
    expect(snapshotCover({ coverUrl: 'blob:xyz', coverSource: 'online' })).toBeUndefined();
  });

  it('keeps a remote address only when the picture came from the network', () => {
    expect(
      snapshotCover({
        coverUrl: 'https://img.example/a.jpg',
        coverSource: 'online',
      })
    ).toEqual({ key: undefined, remoteUrl: 'https://img.example/a.jpg', source: 'online' });
    expect(
      snapshotCover({ coverUrl: 'https://img.example/a.jpg', coverSource: 'local' })
    ).toBeUndefined();
  });

  it('returns nothing when the row shows no picture', () => {
    expect(snapshotCover({})).toBeUndefined();
  });
});

describe('coverFieldsFor', () => {
  it('clears both pointers for an empty snapshot', () => {
    expect(coverFieldsFor({})).toEqual({
      coverKey: null,
      coverRemoteUrl: null,
      coverSource: undefined,
    });
  });

  it('brings back the key, the address and the source', () => {
    expect(
      coverFieldsFor({ key: 'abc', remoteUrl: 'https://x/a.jpg', source: 'online' })
    ).toEqual({
      coverKey: 'abc',
      coverRemoteUrl: 'https://x/a.jpg',
      coverSource: 'online',
    });
  });
});
