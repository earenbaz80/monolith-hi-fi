// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../src/types/audio';
import { hasLocalTrackCover, saveLocalTrackCover } from '../src/services/localLibraryDb';
import { persistCoverBlob } from '../src/services/coverStore';
import { coverUndoResult, snapshotCover } from '../src/utils/coverUndo';
import { showsWrongCover } from '../src/utils/coverRepair';

vi.mock('../src/services/localLibraryDb', () => ({
  coverKeyFor: vi.fn(async () => 'key-1'),
  hasLocalTrackCover: vi.fn(async () => true),
  saveLocalTrackCover: vi.fn(async () => true),
}));

const hasMock = vi.mocked(hasLocalTrackCover);
const saveMock = vi.mocked(saveLocalTrackCover);
const coverBytes = new Blob([new Uint8Array(2048)], { type: 'image/jpeg' });

function fileTrack(fields: Partial<Track> = {}): Track {
  return {
    id: 't1',
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    duration: 180,
    format: 'FLAC',
    sampleRate: '44100',
    bitDepth: '16',
    genre: 'Rock',
    notes: '',
    sourceType: 'file',
    ...fields,
  } as Track;
}

/** A row showing the picture inside its own file. */
const fileCoverRow = (): Track =>
  fileTrack({
    coverUrl: 'blob:file',
    coverSource: 'local',
    localCoverKey: 'inside',
    artKey: 'inside',
  });

describe('an internet cover, restored and undone', () => {
  beforeEach(() => {
    hasMock.mockClear();
    hasMock.mockResolvedValue(true);
    saveMock.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      headers: new Headers({ 'content-type': 'image/jpeg' }),
      blob: async () => coverBytes,
    } as unknown as Response)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the bytes of the download over the art inside the file', async () => {
    // The row already holds the file's picture: the download must still store
    // its own bytes, or the row would claim a picture it does not show.
    await expect(
      persistCoverBlob('t1', 'https://img.example/a.jpg', { keep: false })
    ).resolves.toBe('key-1');
    expect(saveMock).toHaveBeenCalledWith('t1', coverBytes);
  });

  it('brings the download back after the file cover was restored', async () => {
    // What the download left on the row.
    const online = fileTrack({
      coverUrl: 'https://img.example/a.jpg',
      coverSource: 'online',
      localCoverKey: 'key-1',
      artKey: 'inside',
    });

    // "Show the picture inside the file" keeps what the row showed.
    const undo = snapshotCover(online);
    expect(undo).toEqual({ key: 'key-1', remoteUrl: 'https://img.example/a.jpg', source: 'online' });
    const restored = { ...fileCoverRow(), coverUndo: undo };

    // The store still keeps those bytes, so the undo shows them again.
    const result = coverUndoResult(restored, true);
    expect(result?.art).toBe('bytes');
    expect(result?.localCoverKey).toBe('key-1');
    expect(result?.fields).toMatchObject({
      coverKey: 'key-1',
      coverRemoteUrl: 'https://img.example/a.jpg',
      coverSource: 'online',
      coverOrigin: 'user',
    });

    const afterUndo = fileTrack({
      coverUrl: 'blob:downloaded',
      coverSource: result?.coverSource,
      localCoverKey: result?.localCoverKey,
      artKey: 'inside',
      coverOrigin: result?.fields.coverOrigin,
      coverUndo: result?.fields.coverUndo,
    });
    // The automatic repair pass must leave the listener's undo alone, and the
    // row can be undone again.
    expect(showsWrongCover(afterUndo)).toBe(false);
    // The row shows the stored bytes, so its own address is not needed here;
    // the record keeps that address next to the key.
    expect(snapshotCover(afterUndo)).toEqual({
      key: 'key-1',
      remoteUrl: undefined,
      source: 'online',
    });
  });

  it('never hands back the file art as if it were the download', () => {
    // Rows stored before the fix carry the file's key while showing a download.
    const broken = fileTrack({
      coverUrl: 'https://img.example/a.jpg',
      coverSource: 'online',
      localCoverKey: 'inside',
      artKey: 'inside',
    });

    expect(snapshotCover(broken)).toEqual({
      key: undefined,
      remoteUrl: 'https://img.example/a.jpg',
      source: 'online',
    });
    const result = coverUndoResult({ ...fileCoverRow(), coverUndo: snapshotCover(broken) }, false);
    expect(result?.art).toBe('remote');
    expect(result?.fields.coverKey).toBeNull();
    expect(result?.fields.coverRemoteUrl).toBe('https://img.example/a.jpg');
  });

  it('goes back to the address when the snapshot names the file art', () => {
    // Rows repaired before the snapshot was guarded: the undo says "download"
    // but its key is the art inside the file, so the bytes are the wrong ones.
    const restored = fileTrack({
      ...fileCoverRow(),
      coverUndo: {
        key: 'inside',
        remoteUrl: 'https://img.example/a.jpg',
        source: 'online' as const,
      },
    });

    const result = coverUndoResult(restored, true);
    expect(result?.art).toBe('remote');
    expect(result?.remoteUrl).toBe('https://img.example/a.jpg');
    expect(result?.localCoverKey).toBeUndefined();
    expect(result?.fields).toMatchObject({
      coverKey: null,
      coverRemoteUrl: 'https://img.example/a.jpg',
      coverSource: 'online',
      coverOrigin: 'user',
    });
  });

  it('still uses the bytes when the snapshot is the file picture on purpose', () => {
    const restored = fileTrack({
      ...fileCoverRow(),
      coverUndo: { key: 'inside', remoteUrl: undefined, source: 'local' as const },
    });
    expect(coverUndoResult(restored, true)?.art).toBe('bytes');
  });

  it('takes a download away when the row had no picture before it', () => {
    const restored = fileTrack({ ...fileCoverRow(), coverUndo: {} });
    const result = coverUndoResult(restored, false);
    expect(result?.art).toBe('none');
    expect(result?.fields).toMatchObject({
      coverKey: null,
      coverRemoteUrl: null,
      coverSource: undefined,
      coverOrigin: 'user',
    });
  });
});
