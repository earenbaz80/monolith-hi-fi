import { describe, expect, it } from 'vitest';
import { coverUndoResult, snapshotCover } from '../src/utils/coverUndo';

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

  it('drops a key that names the picture inside the file', () => {
    // The row shows a download whose bytes were never stored: the key still
    // points at the file's art, so it cannot stand for the download.
    expect(
      snapshotCover({
        coverUrl: 'https://img.example/a.jpg',
        coverSource: 'online',
        localCoverKey: 'inside',
        artKey: 'inside',
      })
    ).toEqual({ key: undefined, remoteUrl: 'https://img.example/a.jpg', source: 'online' });
  });

  it('returns nothing when the row shows no picture', () => {
    expect(snapshotCover({})).toBeUndefined();
  });
});

describe('coverUndoResult', () => {
  const restored = {
    localCoverKey: 'inside',
    coverUrl: 'blob:file',
    coverSource: 'local' as const,
    artKey: 'inside',
    coverUndo: { key: 'down', remoteUrl: 'https://x/a.jpg', source: 'online' as const },
  };

  it('shows the stored bytes when the store still keeps them', () => {
    expect(coverUndoResult(restored, true)).toMatchObject({
      art: 'bytes',
      localCoverKey: 'down',
      coverSource: 'online',
      fields: { coverKey: 'down', coverRemoteUrl: 'https://x/a.jpg', coverSource: 'online' },
    });
  });

  it('falls back to the address when the bytes are gone', () => {
    expect(coverUndoResult(restored, false)).toMatchObject({
      art: 'remote',
      remoteUrl: 'https://x/a.jpg',
      localCoverKey: undefined,
      fields: { coverKey: null, coverRemoteUrl: 'https://x/a.jpg' },
    });
  });

  it('takes the picture away when the row had none', () => {
    const result = coverUndoResult({ ...restored, coverUndo: {} }, false);
    expect(result?.art).toBe('none');
    expect(result?.fields).toEqual({
      coverKey: null,
      coverRemoteUrl: null,
      coverSource: undefined,
      coverOrigin: 'user',
      coverUndo: { key: 'inside', remoteUrl: undefined, source: 'local' },
    });
  });

  it('marks the result as the listener choice, so the repair leaves it', () => {
    expect(coverUndoResult(restored, true)?.fields.coverOrigin).toBe('user');
  });

  it('does nothing without a picture to go back to', () => {
    expect(coverUndoResult({ ...restored, coverUndo: undefined }, true)).toBeUndefined();
  });
});
