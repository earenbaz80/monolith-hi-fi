import { describe, expect, it } from 'vitest';
import {
  selectPresenceUpdates,
  type PresenceTrack,
  type ScannedFileEntry,
} from '../src/services/libraryPresence';

function entry(relativePath: string, fileSignature = `${relativePath}::100`): ScannedFileEntry {
  return {
    file: { name: relativePath.split('/').pop() ?? relativePath } as unknown as File,
    relativePath,
    fileSignature,
  };
}

function track(overrides: Partial<PresenceTrack> & { id: string }): PresenceTrack {
  return {
    sourceType: 'file',
    sourceFolderId: 'folder-1',
    ...overrides,
  };
}

describe('selectPresenceUpdates', () => {
  it('marks tracks whose relative path is no longer in the folder', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({ id: 'kept', relativePath: 'Album/01.wav' }),
        track({ id: 'deleted', relativePath: 'Album/02.wav' }),
        track({ id: 'moved-out', relativePath: 'Otros/03.wav' }),
      ],
      files: [entry('Album/01.wav')],
    });

    expect(result.missingTrackIds).toEqual(['deleted', 'moved-out']);
    expect(result.relink).toEqual([]);
  });

  it('compares paths case-insensitively and ignores separators and ./ segments', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'a', relativePath: 'Album\\Sub/01.WAV' })],
      files: [entry('./album/sub/01.wav')],
    });

    expect(result.missingTrackIds).toEqual([]);
  });

  it('leaves tracks of other folders and synthesized tracks alone', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({ id: 'other-folder', sourceFolderId: 'folder-2', relativePath: 'Album/01.wav' }),
        track({ id: 'synth', sourceType: 'synth', relativePath: 'Album/01.wav' }),
        track({ id: 'no-folder', sourceFolderId: undefined, relativePath: 'Album/01.wav' }),
      ],
      files: [],
    });

    expect(result.missingTrackIds).toEqual([]);
  });

  it('does not judge tracks that carry neither a path nor a signature', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'legacy-import' })],
      files: [],
    });

    expect(result.missingTrackIds).toEqual([]);
  });

  it('keeps a track present when only its signature matches', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'imported-by-signature', fileSignature: 'song.wav::2048' })],
      files: [entry('Otra carpeta/song.wav', 'song.wav::2048')],
    });

    expect(result.missingTrackIds).toEqual([]);
  });

  it('relinks a missing track whose file reappeared at the same path', () => {
    const back = entry('Album/02.wav');
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({ id: 'back', relativePath: 'Album/02.wav', sourceMissing: true }),
        track({ id: 'still-gone', relativePath: 'Album/03.wav', sourceMissing: true }),
      ],
      files: [back],
    });

    expect(result.relink).toHaveLength(1);
    expect(result.relink[0]).toMatchObject({
      trackId: 'back',
      relativePath: 'album/02.wav',
      fileSignature: back.fileSignature,
    });
    expect(result.relink[0].file).toBe(back.file);
    expect(result.missingTrackIds).toEqual(['still-gone']);
  });

  it('relinks a moved file by signature and reports its new path', () => {
    const moved = entry('Discos nuevos/02.wav', '02.wav::2048');
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'moved',
          relativePath: 'Album/02.wav',
          fileSignature: '02.wav::2048',
          sourceMissing: true,
        }),
      ],
      files: [moved],
    });

    expect(result.relink).toEqual([
      {
        trackId: 'moved',
        file: moved.file,
        relativePath: 'discos nuevos/02.wav',
        fileSignature: '02.wav::2048',
      },
    ]);
    expect(result.missingTrackIds).toEqual([]);
  });

  it('does not relink tracks that were never flagged missing', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'present', relativePath: 'Album/01.wav' })],
      files: [entry('Album/01.wav')],
    });

    expect(result.relink).toEqual([]);
    expect(result.missingTrackIds).toEqual([]);
  });

  it('reports every track missing when the folder comes back empty', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({ id: 'a', relativePath: 'a.wav' }),
        track({ id: 'b', relativePath: 'b.wav' }),
      ],
      files: [],
    });

    expect(result.missingTrackIds).toEqual(['a', 'b']);
  });
});
