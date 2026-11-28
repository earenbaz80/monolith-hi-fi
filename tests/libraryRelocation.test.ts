import { describe, expect, it } from 'vitest';
import {
  applyRelocations,
  selectFolderRelocations,
  type RelocatableTrack,
  type RelocationEntry,
  type RelocationFile,
} from '../src/services/libraryRelocation';

const MTIME = 1_700_000_000_000;

function file(
  name: string,
  size: number,
  relativePath: string,
  mtime = MTIME
): RelocationFile {
  return {
    file: { name, size, lastModified: mtime } as unknown as File,
    relativePath,
    fileSignature: `${name}::${size}::${mtime}`,
  };
}

function track(overrides: Partial<RelocatableTrack> & { id: string }): RelocatableTrack {
  return {
    sourceType: 'file',
    sourceFolderId: 'carpeta-vieja',
    sourceMissing: true,
    ...overrides,
  };
}

describe('selectFolderRelocations', () => {
  it('relinks a missing track when the folder was copied to another path', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          fileSignature: `01.flac::100::${MTIME}`,
        }),
      ],
      files: [file('01.flac', 100, 'Discos/Album/01.flac', MTIME + 90_000)],
    });

    expect(result).toEqual([
      {
        trackId: 't',
        file: expect.anything(),
        folderId: 'carpeta-nueva',
        relativePath: 'Discos/Album/01.flac',
        fileSignature: `01.flac::100::${MTIME + 90_000}`,
      },
    ]);
  });

  it('relinks by signature when the folder was only moved on disk', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [
        track({ id: 't', relativePath: 'Album/01.flac', fileSignature: `01.flac::100::${MTIME}` }),
      ],
      files: [file('01.flac', 100, 'Otra/01.flac')],
    });

    expect(result.map((item) => item.trackId)).toEqual(['t']);
  });

  it('matches the file name ignoring case', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [track({ id: 't', fileSignature: `Tema.FLAC::100::${MTIME}` })],
      files: [file('tema.flac', 100, 'Nueva/tema.flac', MTIME + 1)],
    });

    expect(result.map((item) => item.trackId)).toEqual(['t']);
  });

  it('leaves present tracks, other folders and generated tracks alone', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [
        track({ id: 'presente', sourceMissing: false, fileSignature: `01.flac::100::${MTIME}` }),
        track({ id: 'ya-en-la-carpeta', sourceFolderId: 'carpeta-nueva', fileSignature: `01.flac::100::${MTIME}` }),
        track({ id: 'synth', sourceType: 'synth', fileSignature: `01.flac::100::${MTIME}` }),
      ],
      files: [file('01.flac', 100, 'Nueva/01.flac')],
    });

    expect(result).toEqual([]);
  });

  it('skips tracks without a stored signature', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [track({ id: 'sin-firma', relativePath: 'Album/01.flac' })],
      files: [file('01.flac', 100, 'Nueva/01.flac')],
    });

    expect(result).toEqual([]);
  });

  it('prefers the exact signature among files with the same name and size', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [
        track({ id: 't', fileSignature: `01.flac::100::${MTIME}` }),
      ],
      files: [
        file('01.flac', 100, 'A/01.flac', MTIME + 10),
        file('01.flac', 100, 'B/01.flac', MTIME),
      ],
    });

    expect(result).toHaveLength(1);
    expect(result[0].relativePath).toBe('B/01.flac');
  });

  it('skips a track when two files share its name and size', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [track({ id: 't', fileSignature: `01.flac::100::${MTIME}` })],
      files: [
        file('01.flac', 100, 'A/01.flac', MTIME + 10),
        file('01.flac', 100, 'B/01.flac', MTIME + 20),
      ],
    });

    expect(result).toEqual([]);
  });

  it('never attaches the same file to two tracks', () => {
    const result = selectFolderRelocations({
      folderId: 'carpeta-nueva',
      tracks: [
        track({ id: 't1', fileSignature: `01.flac::100::${MTIME}` }),
        track({ id: 't2', fileSignature: `01.flac::100::${MTIME}` }),
      ],
      files: [file('01.flac', 100, 'Nueva/01.flac')],
    });

    expect(result.map((item) => item.trackId)).toEqual(['t1']);
  });

  it('does nothing without files', () => {
    expect(
      selectFolderRelocations({
        folderId: 'carpeta-nueva',
        tracks: [track({ id: 't', fileSignature: `01.flac::100::${MTIME}` })],
        files: [],
      })
    ).toEqual([]);
  });
});

describe('applyRelocations', () => {
  const relocation: RelocationEntry = {
    trackId: 't',
    file: { name: '01.flac', size: 100 } as unknown as File,
    folderId: 'carpeta-nueva',
    relativePath: 'discos/album/01.flac',
    fileSignature: `01.flac::100::${MTIME + 90_000}`,
  };

  it('rewrites folder, path and signature and clears the missing flag', () => {
    const [updated] = applyRelocations(
      [
        track({
          id: 't',
          relativePath: 'album/01.flac',
          fileSignature: `01.flac::100::${MTIME}`,
        }),
      ],
      [relocation]
    );

    expect(updated).toEqual({
      id: 't',
      sourceType: 'file',
      sourceFolderId: 'carpeta-nueva',
      sourceMissing: false,
      relativePath: 'discos/album/01.flac',
      fileSignature: `01.flac::100::${MTIME + 90_000}`,
    });
  });

  it('keeps the ids, so playlists and recent history still resolve', () => {
    const tracks = [track({ id: 't', relativePath: 'album/01.flac' }), track({ id: 'otra' })];
    const playlists = [{ id: 'pl', name: 'pl', trackIds: ['t'], createdAt: 1, updatedAt: 1 }];
    const history = [{ trackId: 't', playedAt: 1, resumeAt: 30 }];

    const updated = applyRelocations(tracks, [relocation]);

    expect(updated.map((item) => item.id)).toEqual(['t', 'otra']);
    expect(playlists[0].trackIds.every((id) => updated.some((item) => item.id === id))).toBe(true);
    expect(history.every((entry) => updated.some((item) => item.id === entry.trackId))).toBe(true);
  });

  it('returns the same array when there is nothing to relocate', () => {
    const tracks = [track({ id: 't' })];

    expect(applyRelocations(tracks, [])).toBe(tracks);
  });
});
