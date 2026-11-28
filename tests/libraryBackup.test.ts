import { describe, expect, it } from 'vitest';
import type { Playlist, Track } from '../src/types/audio';
import {
  applyPlaylistRestore,
  buildLibraryBackup,
  LIBRARY_BACKUP_FORMAT,
  LIBRARY_BACKUP_VERSION,
  parseLibraryBackup,
  pickBackupSettings,
  planLibraryRestore,
  summarizeLibraryRestore,
} from '../src/utils/libraryBackup';

function track(overrides: Partial<Track> = {}): Track {
  return {
    id: 't1',
    indexLabel: '01',
    title: 'Signal Orange',
    artist: 'Monolith Unit',
    album: 'Hardware Test',
    duration: 184,
    format: 'FLAC',
    sampleRate: '48kHz',
    bitDepth: '24-bit',
    genre: 'Ambient Techno',
    notes: '',
    sourceType: 'file',
    ...overrides,
  };
}

function playlist(overrides: Partial<Playlist> = {}): Playlist {
  return {
    id: 'p1',
    name: 'Sessions',
    trackIds: ['t1'],
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

const backupOf = (overrides: Record<string, unknown> = {}) => ({
  format: LIBRARY_BACKUP_FORMAT,
  version: LIBRARY_BACKUP_VERSION,
  exportedAt: '2026-11-28T00:00:00.000Z',
  tracks: [],
  playlists: [],
  settings: {},
  ...overrides,
});

describe('buildLibraryBackup', () => {
  it('leaves the built-in synth out of the backup', () => {
    const backup = buildLibraryBackup({
      tracks: [track(), track({ id: 'synth', sourceType: 'synth' })],
      playlists: [],
      settings: {},
    });

    expect(backup.tracks.map((entry) => entry.id)).toEqual(['t1']);
  });

  it('drops the URLs that only work in this tab', () => {
    const backup = buildLibraryBackup({
      tracks: [
        track({
          objectUrl: 'blob:http://localhost/abc',
          coverUrl: 'blob:http://localhost/cover',
        }),
      ],
      playlists: [],
      settings: {},
    });

    expect(backup.tracks[0]).not.toHaveProperty('objectUrl');
    expect(backup.tracks[0]).not.toHaveProperty('coverUrl');
  });

  it('carries the statistics and loudness of each track', () => {
    const backup = buildLibraryBackup({
      tracks: [track({ playCount: 7, lastPlayedAt: 1_700_000_000_000, loudnessLufs: -14.2 })],
      playlists: [],
      settings: {},
    });

    expect(backup.tracks[0]).toMatchObject({
      playCount: 7,
      lastPlayedAt: 1_700_000_000_000,
      loudnessLufs: -14.2,
    });
  });

  it('writes the format stamp, keeps the requested date and filters settings', () => {
    const backup = buildLibraryBackup({
      tracks: [],
      playlists: [],
      settings: { 'monolith-theme': '"dark"', 'monolith-volume-v1': '0.5', 'leftover': 'x' },
      exportedAt: '2026-01-02T03:04:05.000Z',
    });

    expect(backup.format).toBe(LIBRARY_BACKUP_FORMAT);
    expect(backup.version).toBe(LIBRARY_BACKUP_VERSION);
    expect(backup.exportedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(backup.settings).toEqual({ 'monolith-theme': '"dark"', 'monolith-volume-v1': '0.5' });
  });
});

describe('pickBackupSettings', () => {
  it('keeps strings of known keys and ignores everything else', () => {
    expect(
      pickBackupSettings({
        'monolith-eq-v1': '{"gains":[]}',
        'monolith-theme': 3,
        'monolith-current-track-v1': 't1',
      })
    ).toEqual({ 'monolith-eq-v1': '{"gains":[]}' });
  });
});

describe('parseLibraryBackup', () => {
  it('rejects a file that is not JSON', () => {
    expect(parseLibraryBackup('not json')).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('rejects another application file', () => {
    expect(parseLibraryBackup(JSON.stringify({ format: 'something-else', version: 1 }))).toEqual({
      ok: false,
      reason: 'format',
    });
  });

  it('rejects a version it cannot read', () => {
    expect(parseLibraryBackup(JSON.stringify(backupOf({ version: 99 })))).toEqual({
      ok: false,
      reason: 'version',
    });
  });

  it('keeps the valid rows and drops the broken ones', () => {
    const result = parseLibraryBackup(
      JSON.stringify(
        backupOf({
          tracks: [{ id: '' }, 'junk', { id: 'ok', title: 'Fine', duration: 'NaN' }],
          playlists: [{ id: 'p1', name: 'Mix', trackIds: ['ok', 5] }],
        })
      )
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.backup.tracks).toHaveLength(1);
    expect(result.backup.tracks[0]).toMatchObject({ id: 'ok', duration: 0 });
    expect(result.backup.playlists[0].trackIds).toEqual(['ok']);
  });

  it('survives a file without settings or lists', () => {
    const result = parseLibraryBackup(
      JSON.stringify({ format: LIBRARY_BACKUP_FORMAT, version: LIBRARY_BACKUP_VERSION })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.backup.settings).toEqual({});
    expect(result.backup.playlists).toEqual([]);
  });
});

describe('planLibraryRestore', () => {
  const backup = (overrides: Record<string, unknown> = {}) => {
    const parsed = parseLibraryBackup(JSON.stringify(backupOf(overrides)));
    if (!parsed.ok) throw new Error('bad fixture');
    return parsed.backup;
  };

  it('matches by id and only raises the statistics', () => {
    const plan = planLibraryRestore({
      backup: backup({
        tracks: [{ id: 't1', title: 'Signal Orange', playCount: 9, lastPlayedAt: 500 }],
      }),
      tracks: [track({ playCount: 4, lastPlayedAt: 200 })],
      playlists: [],
    });

    expect(plan.trackUpdates).toEqual([{ id: 't1', patch: { playCount: 9, lastPlayedAt: 500 } }]);
    expect(plan.tracksToAdd).toEqual([]);
  });

  it('never lowers a count that the library already has', () => {
    const plan = planLibraryRestore({
      backup: backup({ tracks: [{ id: 't1', title: 'Signal Orange', playCount: 2 }] }),
      tracks: [track({ playCount: 11 })],
      playlists: [],
    });

    expect(plan.trackUpdates).toEqual([]);
  });

  it('matches a renamed row by its file signature', () => {
    const plan = planLibraryRestore({
      backup: backup({
        tracks: [{ id: 'old-id', title: 'Signal Orange', fileSignature: 'a.mp3::100::7', playCount: 3 }],
      }),
      tracks: [track({ id: 'new-id', fileSignature: 'a.mp3::100::7' })],
      playlists: [],
    });

    expect(plan.trackUpdates).toEqual([{ id: 'new-id', patch: { playCount: 3 } }]);
  });

  it('matches a folder track by its path inside the linked folder', () => {
    const plan = planLibraryRestore({
      backup: backup({
        tracks: [
          {
            id: 'old',
            title: 'Signal Orange',
            sourceFolderId: 'f1',
            relativePath: 'Albums/a.flac',
            lastPlayedAt: 700,
          },
        ],
      }),
      tracks: [track({ id: 'new', sourceFolderId: 'f1', relativePath: 'Albums/a.flac' })],
      playlists: [],
    });

    expect(plan.trackUpdates).toEqual([{ id: 'new', patch: { lastPlayedAt: 700 } }]);
  });

  it('restores the loudness only when the library has none', () => {
    const plan = planLibraryRestore({
      backup: backup({
        tracks: [{ id: 't1', title: 'Signal Orange', loudnessLufs: -12.5, peakDb: -1.1 }],
      }),
      tracks: [track({ loudnessLufs: -16 })],
      playlists: [],
    });

    expect(plan.trackUpdates).toEqual([]);
  });

  it('brings back folder tracks whose audio the folder can relink', () => {
    const plan = planLibraryRestore({
      backup: backup({
        tracks: [
          { id: 'a', title: 'A', sourceFolderId: 'f1', relativePath: 'A.flac' },
          { id: 'b', title: 'B', sourceFolderId: 'f1', relativePath: 'B.flac' },
        ],
      }),
      tracks: [track({ id: 'a', sourceFolderId: 'f1', relativePath: 'A.flac' })],
      playlists: [],
    });

    expect(plan.tracksToAdd.map((entry) => entry.id)).toEqual(['b']);
    expect(plan.skippedTracks).toBe(0);
  });

  it('skips loose files: their audio is not in the backup', () => {
    const plan = planLibraryRestore({
      backup: backup({ tracks: [{ id: 'loose', title: 'Loose' }] }),
      tracks: [],
      playlists: [],
    });

    expect(plan.tracksToAdd).toEqual([]);
    expect(plan.skippedTracks).toBe(1);
  });

  it('unions an existing playlist and takes its name from the newer side', () => {
    const plan = planLibraryRestore({
      backup: backup({
        playlists: [
          { id: 'p1', name: 'Sessions VIP', trackIds: ['t2'], createdAt: 50, updatedAt: 900 },
        ],
      }),
      tracks: [],
      playlists: [playlist({ trackIds: ['t1'] })],
    });

    expect(plan.playlistsToAdd).toEqual([]);
    expect(plan.playlistUpdates[0]).toMatchObject({
      id: 'p1',
      name: 'Sessions VIP',
      trackIds: ['t1', 't2'],
      updatedAt: 900,
    });
  });

  it('adds playlists the library does not have', () => {
    const plan = planLibraryRestore({
      backup: backup({ playlists: [{ id: 'p9', name: 'Night', trackIds: ['t1'] }] }),
      tracks: [],
      playlists: [],
    });

    expect(plan.playlistsToAdd.map((entry) => entry.id)).toEqual(['p9']);
  });

  it('carries the settings through untouched', () => {
    const plan = planLibraryRestore({
      backup: backup({ settings: { 'monolith-theme': '"phosphor"' } }),
      tracks: [],
      playlists: [],
    });

    expect(plan.settings).toEqual({ 'monolith-theme': '"phosphor"' });
  });
});

describe('summarizeLibraryRestore', () => {
  const localTrack = track({ id: 't1', playCount: 1, sourceFolderId: 'f1', relativePath: 'a.flac' });
  const folderTrack = (id: string) => ({
    id,
    indexLabel: '02',
    title: id,
    artist: '',
    album: '',
    genre: '',
    duration: 10,
    format: 'FLAC',
    sampleRate: '48kHz',
    bitDepth: '24-bit',
    notes: '',
    sourceFolderId: 'f1',
    relativePath: `${id}.flac`,
  });

  it('counts what the restore would write, warned preferences included', () => {
    const playlists = [playlist({ id: 'p1', name: 'Sessions', trackIds: ['t1'] })];
    const plan = planLibraryRestore({
      backup: {
        format: LIBRARY_BACKUP_FORMAT,
        version: LIBRARY_BACKUP_VERSION,
        exportedAt: '',
        tracks: [
          { ...localTrack, playCount: 9 },
          folderTrack('t2'),
          { ...folderTrack('t3'), sourceFolderId: undefined, relativePath: undefined },
        ],
        playlists: [{ id: 'p9', name: 'Fresh', trackIds: [], createdAt: 1, updatedAt: 1 }],
        settings: { 'monolith-theme': '"dark"', 'monolith-eq-v1': '{}' },
      },
      tracks: [localTrack],
      playlists,
    });

    const summary = summarizeLibraryRestore({ plan, playlists });

    expect(summary).toMatchObject({
      tracksUpdated: 1,
      tracksAdded: 1,
      tracksSkipped: 1,
      playlistsAdded: 1,
      playlistsMerged: 0,
      settings: 2,
      empty: false,
    });
    expect(summary.playlistsRenamed).toEqual([]);
  });

  it('names the lists a newer backup would rename instead of hiding it', () => {
    const playlists = [playlist({ id: 'p1', name: 'Sessions', updatedAt: 100 })];
    const plan = planLibraryRestore({
      backup: {
        format: LIBRARY_BACKUP_FORMAT,
        version: LIBRARY_BACKUP_VERSION,
        exportedAt: '',
        tracks: [],
        playlists: [{ id: 'p1', name: 'Late nights', trackIds: ['t1'], createdAt: 100, updatedAt: 500 }],
        settings: {},
      },
      tracks: [],
      playlists,
    });

    const summary = summarizeLibraryRestore({ plan, playlists });

    expect(summary.playlistsMerged).toBe(1);
    expect(summary.playlistsRenamed).toEqual([
      { id: 'p1', from: 'Sessions', to: 'Late nights' },
    ]);
  });

  it('reports an empty plan when the library already matches the file', () => {
    const playlists = [playlist({ id: 'p1', name: 'Sessions', updatedAt: 500 })];
    const plan = planLibraryRestore({
      backup: {
        format: LIBRARY_BACKUP_FORMAT,
        version: LIBRARY_BACKUP_VERSION,
        exportedAt: '',
        tracks: [],
        playlists: [{ id: 'p1', name: 'Older name', trackIds: ['t1'], createdAt: 100, updatedAt: 100 }],
        settings: {},
      },
      tracks: [],
      playlists,
    });

    expect(summarizeLibraryRestore({ plan, playlists })).toMatchObject({
      playlistsMerged: 0,
      playlistsRenamed: [],
      empty: true,
    });
  });
});

describe('applyPlaylistRestore', () => {
  it('keeps the current order, updates in place and appends the new ones', () => {
    const current = [playlist({ id: 'p1', name: 'Old', trackIds: ['t1'] }), playlist({ id: 'p2' })];
    const plan = planLibraryRestore({
      backup: {
        format: LIBRARY_BACKUP_FORMAT,
        version: LIBRARY_BACKUP_VERSION,
        exportedAt: '',
        tracks: [],
        playlists: [
          { id: 'p1', name: 'New', trackIds: ['t9'], createdAt: 100, updatedAt: 500 },
          { id: 'p3', name: 'Third', trackIds: [], createdAt: 1, updatedAt: 1 },
        ],
        settings: {},
      },
      tracks: [],
      playlists: current,
    });

    const merged = applyPlaylistRestore(current, plan);

    expect(merged.map((entry) => entry.id)).toEqual(['p1', 'p2', 'p3']);
    expect(merged[0]).toMatchObject({ name: 'New', trackIds: ['t1', 't9'] });
  });
});
