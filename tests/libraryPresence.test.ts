import { describe, expect, it } from 'vitest';
import {
  BULK_METADATA_REFRESH_THRESHOLD,
  planPresenceRefresh,
  selectPresenceUpdates,
  type PresenceEntry,
  type PresenceTrack,
  type ScannedFileEntry,
} from '../src/services/libraryPresence';

const MTIME = 1_700_000_000_000;

function entry(relativePath: string, fileSignature?: string): ScannedFileEntry {
  const name = relativePath.split('/').pop() ?? relativePath;
  const signature = fileSignature ?? `${name}::100::${MTIME}`;
  // Moved files are paired by the size the browser reports on the File, so the
  // stub has to carry the same one its signature describes.
  const segments = signature.split('::');
  return {
    file: { name, size: Number(segments[segments.length - 2]) } as unknown as File,
    relativePath,
    fileSignature: signature,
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
        track({ id: 'kept', relativePath: 'Album/01.wav', fileSignature: `01.wav::100::${MTIME}` }),
        track({ id: 'deleted', relativePath: 'Album/02.wav', fileSignature: `02.wav::100::${MTIME}` }),
        track({ id: 'moved-out', relativePath: 'Otros/03.wav', fileSignature: `03.wav::100::${MTIME}` }),
      ],
      files: [entry('Album/01.wav')],
    });

    expect(result.missingTrackIds).toEqual(['deleted', 'moved-out']);
    expect(result.relink).toEqual([]);
    expect(result.edited).toEqual([]);
  });

  it('compares paths case-insensitively and ignores separators and ./ segments', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'a',
          relativePath: 'Album\\Sub/01.WAV',
          fileSignature: `01.WAV::100::${MTIME}`,
        }),
      ],
      files: [entry('./album/sub/01.wav', `01.WAV::100::${MTIME}`)],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.edited).toEqual([]);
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
    expect(result.edited).toEqual([]);
  });

  it('does not judge tracks that carry neither a path nor a signature', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'legacy-import' })],
      files: [],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.edited).toEqual([]);
  });

  it('upgrades a legacy signature in place without rereading the file', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'legacy', relativePath: 'Album/01.wav', fileSignature: '01.wav::100' })],
      files: [entry('Album/01.wav')],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.edited).toEqual([
      {
        trackId: 'legacy',
        file: expect.anything(),
        relativePath: 'album/01.wav',
        fileSignature: `01.wav::100::${MTIME}`,
        metadataChanged: false,
        pathChanged: false,
      },
    ]);
  });

  it('records a signature for a track that never had one', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'unsigned', relativePath: 'Album/01.wav' })],
      files: [entry('Album/01.wav')],
    });

    expect(result.edited.map((item) => item.trackId)).toEqual(['unsigned']);
    expect(result.edited[0].metadataChanged).toBe(false);
  });

  it('flags a re-encoded file with the same name for a metadata refresh', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({ id: 'edited', relativePath: 'Album/01.wav', fileSignature: '01.wav::100::1700000000000' }),
      ],
      files: [entry('Album/01.wav', '01.wav::120::1700000090000')],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.relink).toEqual([]);
    expect(result.edited).toEqual([
      {
        trackId: 'edited',
        file: expect.anything(),
        relativePath: 'album/01.wav',
        fileSignature: '01.wav::120::1700000090000',
        metadataChanged: true,
        pathChanged: false,
      },
    ]);
  });

  it('does not reread a copied file whose modification time changed but not its size', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'copied',
          relativePath: 'Album/01.wav',
          fileSignature: `01.wav::100::${MTIME}`,
        }),
      ],
      files: [entry('Album/01.wav', '01.wav::100::1700000900000')],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.relink).toEqual([]);
    expect(result.edited).toEqual([
      {
        trackId: 'copied',
        file: expect.anything(),
        relativePath: 'album/01.wav',
        fileSignature: '01.wav::100::1700000900000',
        metadataChanged: false,
        pathChanged: false,
      },
    ]);
  });

  it('keeps a whole copied library untouched when no size changed', () => {
    const files = ['01.wav', '02.wav', '03.wav'].map((name, i) =>
      entry(`Album/${name}`, `${name}::${100 + i}::1700000900000`)
    );
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: files.map((item, i) =>
        track({
          id: `t${i}`,
          relativePath: item.relativePath,
          fileSignature: `${item.file.name}::${100 + i}::${MTIME}`,
        })
      ),
      files,
    });

    expect(result.edited.map((item) => item.metadataChanged)).toEqual([false, false, false]);
    expect(result.missingTrackIds).toEqual([]);
  });

  it('treats a legacy signature with a different size as an edit', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [track({ id: 'legacy-edited', relativePath: 'Album/01.wav', fileSignature: '01.wav::100' })],
      files: [entry('Album/01.wav', '01.wav::150::1700000090000')],
    });

    expect(result.edited).toHaveLength(1);
    expect(result.edited[0].metadataChanged).toBe(true);
  });

  it('keeps a track present when only its signature matches', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({ id: 'imported-by-signature', fileSignature: `song.wav::2048::${MTIME}` }),
      ],
      files: [entry('Otra carpeta/song.wav', `song.wav::2048::${MTIME}`)],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.edited).toEqual([]);
  });

  it('relinks a missing track whose file reappeared at the same path', () => {
    const back = entry('Album/02.wav');
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'back',
          relativePath: 'Album/02.wav',
          fileSignature: `02.wav::100::${MTIME}`,
          sourceMissing: true,
        }),
        track({
          id: 'still-gone',
          relativePath: 'Album/03.wav',
          fileSignature: `03.wav::100::${MTIME}`,
          sourceMissing: true,
        }),
      ],
      files: [back],
    });

    expect(result.relink).toHaveLength(1);
    expect(result.relink[0]).toMatchObject({
      trackId: 'back',
      relativePath: 'album/02.wav',
      fileSignature: back.fileSignature,
      metadataChanged: false,
    });
    expect(result.relink[0].file).toBe(back.file);
    expect(result.missingTrackIds).toEqual(['still-gone']);
  });

  it('relinks a moved file by signature and reports its new path', () => {
    const moved = entry('Discos nuevos/02.wav', `02.wav::2048::${MTIME}`);
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'moved',
          relativePath: 'Album/02.wav',
          fileSignature: `02.wav::2048::${MTIME}`,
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
        fileSignature: `02.wav::2048::${MTIME}`,
        metadataChanged: false,
        pathChanged: true,
      },
    ]);
    expect(result.missingTrackIds).toEqual([]);
  });

  it('does not relink tracks that were never flagged missing', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'present',
          relativePath: 'Album/01.wav',
          fileSignature: `01.wav::100::${MTIME}`,
        }),
      ],
      files: [entry('Album/01.wav')],
    });

    expect(result.relink).toEqual([]);
    expect(result.missingTrackIds).toEqual([]);
    expect(result.edited).toEqual([]);
  });

  it('relinks a file moved inside the folder even though the copy changed the mtime', () => {
    // Copy + delete: same bytes, new modification time, another path.
    const moved = entry('Otros/02 tema.wav', `02 tema.wav::2048::1700000900000`);
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'moved',
          relativePath: 'Album/02 tema.wav',
          fileSignature: `02 tema.wav::2048::${MTIME}`,
        }),
      ],
      files: [moved],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.relink).toEqual([]);
    expect(result.edited).toEqual([
      {
        trackId: 'moved',
        file: moved.file,
        relativePath: 'otros/02 tema.wav',
        fileSignature: `02 tema.wav::2048::1700000900000`,
        metadataChanged: false,
        pathChanged: true,
      },
    ]);
  });

  it('relinks a missing track whose file came back under another path with a new mtime', () => {
    const back = entry('Otros/02.wav', `02.wav::2048::1700000900000`);
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'back',
          relativePath: 'Album/02.wav',
          fileSignature: `02.wav::2048::${MTIME}`,
          sourceMissing: true,
        }),
      ],
      files: [back],
    });

    expect(result.missingTrackIds).toEqual([]);
    expect(result.relink).toEqual([
      {
        trackId: 'back',
        file: back.file,
        relativePath: 'otros/02.wav',
        fileSignature: `02.wav::2048::1700000900000`,
        metadataChanged: false,
        pathChanged: true,
      },
    ]);
  });

  it('does not guess between two files with the same name and size', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'ambiguous',
          relativePath: 'Album/01.wav',
          fileSignature: `01.wav::100::${MTIME}`,
        }),
      ],
      files: [
        entry('A/01.wav', '01.wav::100::1700000900001'),
        entry('B/01.wav', '01.wav::100::1700000900002'),
      ],
    });

    expect(result.missingTrackIds).toEqual(['ambiguous']);
    expect(result.edited).toEqual([]);
    expect(result.relink).toEqual([]);
  });

  it('does not attach a moved file that another track already points at', () => {
    const shared = entry('Album/02.wav', '02.wav::100::1700000900000');
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'present',
          relativePath: 'Album/02.wav',
          fileSignature: `02.wav::100::${MTIME}`,
        }),
        track({
          id: 'moved',
          relativePath: 'Album/03.wav',
          fileSignature: `02.wav::100::${MTIME}`,
        }),
      ],
      files: [shared],
    });

    expect(result.missingTrackIds).toEqual(['moved']);
    // The present track still owns the file; only its signature is upgraded.
    expect(result.edited.map((item) => item.trackId)).toEqual(['present']);
  });

  it('hands a moved file to only one of two tracks with the same name and size', () => {
    const moved = entry('Otros/01.wav', '01.wav::100::1700000900000');
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({
          id: 'primera',
          relativePath: 'Album/01.wav',
          fileSignature: `01.wav::100::${MTIME}`,
        }),
        track({
          id: 'segunda',
          relativePath: 'Copia/01.wav',
          fileSignature: `01.wav::100::${MTIME}`,
        }),
      ],
      files: [moved],
    });

    expect(result.edited.map((item) => item.trackId)).toEqual(['primera']);
    expect(result.missingTrackIds).toEqual(['segunda']);
  });

  it('reports every track missing when the folder comes back empty', () => {
    const result = selectPresenceUpdates({
      folderId: 'folder-1',
      tracks: [
        track({ id: 'a', relativePath: 'a.wav', fileSignature: `a.wav::1::${MTIME}` }),
        track({ id: 'b', relativePath: 'b.wav', fileSignature: `b.wav::2::${MTIME}` }),
      ],
      files: [],
    });

    expect(result.missingTrackIds).toEqual(['a', 'b']);
  });
});

function presenceEntry(trackId: string, metadataChanged: boolean): PresenceEntry {
  return {
    trackId,
    file: { name: 'a.wav' } as unknown as File,
    relativePath: 'album/a.wav',
    fileSignature: `a.wav::100::${MTIME}`,
    metadataChanged,
    pathChanged: false,
  };
}

describe('planPresenceRefresh', () => {
  it('applies a few real edits without asking', () => {
    const entries = [presenceEntry('a', true), presenceEntry('b', true)];

    expect(planPresenceRefresh(entries)).toEqual({ apply: entries, pending: [] });
  });

  it('applies exactly the threshold without asking', () => {
    const entries = Array.from({ length: BULK_METADATA_REFRESH_THRESHOLD }, (_, i) =>
      presenceEntry(`t${i}`, true)
    );

    expect(planPresenceRefresh(entries).pending).toEqual([]);
    expect(planPresenceRefresh(entries).apply).toHaveLength(BULK_METADATA_REFRESH_THRESHOLD);
  });

  it('holds every real edit back when there are more than the threshold', () => {
    const entries = Array.from({ length: BULK_METADATA_REFRESH_THRESHOLD + 2 }, (_, i) =>
      presenceEntry(`t${i}`, true)
    );

    const plan = planPresenceRefresh(entries);

    expect(plan.apply).toEqual([]);
    expect(plan.pending).toHaveLength(BULK_METADATA_REFRESH_THRESHOLD + 2);
  });

  it('still applies the signature-only entries of a bulk pass', () => {
    const changed = Array.from({ length: BULK_METADATA_REFRESH_THRESHOLD + 1 }, (_, i) =>
      presenceEntry(`changed-${i}`, true)
    );
    const restamped = [presenceEntry('copied-1', false), presenceEntry('copied-2', false)];

    const plan = planPresenceRefresh([...changed, ...restamped]);

    expect(plan.apply).toEqual(restamped);
    expect(plan.pending).toEqual(changed);
  });

  it('honours a custom threshold', () => {
    const entries = [presenceEntry('a', true), presenceEntry('b', true)];

    expect(planPresenceRefresh(entries, { threshold: 1 }).pending).toEqual(entries);
    expect(planPresenceRefresh(entries, { threshold: 2 }).pending).toEqual([]);
  });

  it('does nothing with no entries', () => {
    expect(planPresenceRefresh([])).toEqual({ apply: [], pending: [] });
  });
});
