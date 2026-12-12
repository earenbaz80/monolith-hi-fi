import type { Playlist, Track } from '../types/audio';

/**
 * A library backup carries what the app itself knows: the metadata of every
 * imported track, the playlists and the preferences. The audio never travels:
 * blobs live in the same IndexedDB the backup is meant to survive, so shipping
 * them would turn a few kilobytes into gigabytes for no gain.
 */
export const LIBRARY_BACKUP_FORMAT = 'monolith-hifi-library-backup';
export const LIBRARY_BACKUP_VERSION = 1;

/**
 * Settings are preferences, not session state: the current track, its resume
 * position and the open playlist stay on the device that was playing.
 */
export const BACKUP_SETTING_KEYS = [
  'monolith-theme',
  'monolith-eq-v1',
  'monolith-volume-v1',
  'monolith-autogain-v1',
  'monolith-crossfade-v1',
  'monolith-deep-oled-v1',
  'monolith-gain-mode-v1',
  'monolith-output-device-v1',
  'monolith-lang-v1',
  'monolith-dock-floating-v1',
  'monolith-oled-depth-v1',
  'monolith-haptic-feedback-v1',
  'monolith-lib-subfolders-v1',
  'monolith-lib-autoscan-v1',
  'monolith-lib-autometadata-v1',
  'monolith-carousel-3d-v1',
] as const;

export type BackupSettingKey = (typeof BACKUP_SETTING_KEYS)[number];
export type BackupSettings = Record<string, string>;

/** Track metadata without anything that only exists in this browser. */
export interface BackupTrack {
  id: string;
  indexLabel: string;
  title: string;
  artist: string;
  album: string;
  albumArtist?: string;
  genre: string;
  duration: number;
  format: string;
  sampleRate: string;
  bitDepth: string;
  sourceSampleRate?: number;
  fileSignature?: string;
  sourceFolderId?: string;
  relativePath?: string;
  fileName?: string;
  notes: string;
  lyrics?: string;
  syncedLyrics?: string;
  lyricsSource?: 'offline' | 'online';
  loudnessLufs?: number;
  peakDb?: number;
  playCount?: number;
  lastPlayedAt?: number;
}

export interface LibraryBackup {
  format: typeof LIBRARY_BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  tracks: BackupTrack[];
  playlists: Playlist[];
  settings: BackupSettings;
}

export type BackupParseResult =
  | { ok: true; backup: LibraryBackup }
  | { ok: false; reason: 'unreadable' | 'format' | 'version' };

/** Fields a restore may merge into a track that is already in the library. */
export interface TrackMergePatch {
  playCount?: number;
  lastPlayedAt?: number;
  loudnessLufs?: number;
  peakDb?: number;
}

/** What the settings screen shows after an export or a restore. */
export type LibraryBackupStatus =
  | { kind: 'idle' }
  | { kind: 'exported'; fileName: string; location: string }
  | { kind: 'restored'; tracks: number; playlists: number; skipped: number; settings: number }
  | { kind: 'exportFailed'; reason: 'unavailable' | 'write' }
  | { kind: 'error' };

export interface LibraryRestorePlan {
  trackUpdates: { id: string; patch: TrackMergePatch }[];
  /** Folder tracks: the linked folder can give them their audio back. */
  tracksToAdd: BackupTrack[];
  /** Tracks whose audio lives in this browser's IndexedDB and cannot travel. */
  skippedTracks: number;
  playlistsToAdd: Playlist[];
  playlistUpdates: Playlist[];
  settings: BackupSettings;
}

/**
 * Only files are worth carrying: the built-in synth is code, not library data,
 * and blob URLs die with the tab that created them.
 */
export function toBackupTrack(track: Track): BackupTrack | null {
  if (track.sourceType !== 'file') return null;

  return {
    id: track.id,
    indexLabel: track.indexLabel,
    title: track.title,
    artist: track.artist,
    album: track.album,
    albumArtist: track.albumArtist,
    genre: track.genre,
    duration: track.duration,
    format: track.format,
    sampleRate: track.sampleRate,
    bitDepth: track.bitDepth,
    sourceSampleRate: track.sourceSampleRate,
    fileSignature: track.fileSignature,
    sourceFolderId: track.sourceFolderId,
    relativePath: track.relativePath,
    fileName: track.fileName,
    notes: track.notes,
    lyrics: track.lyrics,
    syncedLyrics: track.syncedLyrics,
    lyricsSource: track.lyricsSource,
    loudnessLufs: track.loudnessLufs,
    peakDb: track.peakDb,
    playCount: track.playCount,
    lastPlayedAt: track.lastPlayedAt,
  };
}

export function buildLibraryBackup(input: {
  tracks: Track[];
  playlists: Playlist[];
  settings: BackupSettings;
  exportedAt?: string;
}): LibraryBackup {
  return {
    format: LIBRARY_BACKUP_FORMAT,
    version: LIBRARY_BACKUP_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    tracks: input.tracks
      .map(toBackupTrack)
      .filter((track): track is BackupTrack => track !== null),
    playlists: input.playlists.map((playlist) => ({
      id: playlist.id,
      name: playlist.name,
      trackIds: [...playlist.trackIds],
      createdAt: playlist.createdAt,
      updatedAt: playlist.updatedAt,
    })),
    settings: pickBackupSettings(input.settings),
  };
}

/** Keeps only known preference keys; anything else in the file is ignored. */
export function pickBackupSettings(raw: Record<string, unknown>): BackupSettings {
  const picked: BackupSettings = {};
  for (const key of BACKUP_SETTING_KEYS) {
    const value = raw[key];
    if (typeof value === 'string') picked[key] = value;
  }
  return picked;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function readBackupTrack(raw: unknown): BackupTrack | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;

  return {
    id,
    indexLabel: str(raw.indexLabel),
    title: str(raw.title, id),
    artist: str(raw.artist),
    album: str(raw.album),
    albumArtist: str(raw.albumArtist) || undefined,
    genre: str(raw.genre),
    duration: optionalNumber(raw.duration) ?? 0,
    format: str(raw.format),
    sampleRate: str(raw.sampleRate),
    bitDepth: str(raw.bitDepth),
    sourceSampleRate: optionalNumber(raw.sourceSampleRate),
    fileSignature: str(raw.fileSignature) || undefined,
    sourceFolderId: str(raw.sourceFolderId) || undefined,
    relativePath: str(raw.relativePath) || undefined,
    fileName: str(raw.fileName) || undefined,
    notes: str(raw.notes),
    lyrics: str(raw.lyrics) || undefined,
    syncedLyrics: str(raw.syncedLyrics) || undefined,
    lyricsSource:
      raw.lyricsSource === 'offline' || raw.lyricsSource === 'online'
        ? raw.lyricsSource
        : undefined,
    loudnessLufs: optionalNumber(raw.loudnessLufs),
    peakDb: optionalNumber(raw.peakDb),
    playCount: optionalNumber(raw.playCount),
    lastPlayedAt: optionalNumber(raw.lastPlayedAt),
  };
}

function readPlaylist(raw: unknown): Playlist | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  const trackIds = Array.isArray(raw.trackIds)
    ? raw.trackIds.filter((value): value is string => typeof value === 'string')
    : [];
  const createdAt = optionalNumber(raw.createdAt) ?? Date.now();
  return {
    id,
    name: str(raw.name, id),
    trackIds,
    createdAt,
    updatedAt: optionalNumber(raw.updatedAt) ?? createdAt,
  };
}

/**
 * Parses a file the user picked. Nothing is trusted: a backup written by hand
 * or by an older version may carry junk in any field, and a single bad row must
 * not take the whole file down.
 */
export function parseLibraryBackup(text: string): BackupParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (!isRecord(raw) || raw.format !== LIBRARY_BACKUP_FORMAT) {
    return { ok: false, reason: 'format' };
  }
  if (optionalNumber(raw.version) !== LIBRARY_BACKUP_VERSION) {
    return { ok: false, reason: 'version' };
  }

  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks
        .map(readBackupTrack)
        .filter((track): track is BackupTrack => track !== null)
    : [];
  const playlists = Array.isArray(raw.playlists)
    ? raw.playlists
        .map(readPlaylist)
        .filter((playlist): playlist is Playlist => playlist !== null)
    : [];

  return {
    ok: true,
    backup: {
      format: LIBRARY_BACKUP_FORMAT,
      version: LIBRARY_BACKUP_VERSION,
      exportedAt: str(raw.exportedAt),
      tracks,
      playlists,
      settings: isRecord(raw.settings) ? pickBackupSettings(raw.settings) : {},
    },
  };
}

/**
 * The same file may be reimported under another name, from another folder or
 * after the library was rebuilt, so identity is the signature first, the path
 * inside a linked folder second, and only then the id.
 */
export function matchBackupTrack(tracks: Track[], backupTrack: BackupTrack): Track | null {
  const byId = tracks.find((track) => track.id === backupTrack.id);
  if (byId) return byId;

  if (backupTrack.fileSignature) {
    const bySignature = tracks.find(
      (track) => track.fileSignature && track.fileSignature === backupTrack.fileSignature
    );
    if (bySignature) return bySignature;
  }

  if (backupTrack.relativePath) {
    const byPath = tracks.find(
      (track) =>
        track.relativePath === backupTrack.relativePath &&
        (track.sourceFolderId ?? '') === (backupTrack.sourceFolderId ?? '')
    );
    if (byPath) return byPath;
  }

  return null;
}

const maxOf = (a: number | undefined, b: number | undefined): number | undefined => {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
};

/**
 * Decides what a restore would change, without touching the library: play
 * counts and loudness only ever grow, folder tracks come back as missing until
 * their folder gives them their audio, and a playlist that exists on both sides
 * is the union of the two.
 */
export function planLibraryRestore(input: {
  backup: LibraryBackup;
  tracks: Track[];
  playlists: Playlist[];
}): LibraryRestorePlan {
  const { backup, tracks, playlists } = input;
  const plan: LibraryRestorePlan = {
    trackUpdates: [],
    tracksToAdd: [],
    skippedTracks: 0,
    playlistsToAdd: [],
    playlistUpdates: [],
    settings: backup.settings,
  };

  for (const backupTrack of backup.tracks) {
    const existing = matchBackupTrack(tracks, backupTrack);
    if (existing) {
      const patch: TrackMergePatch = {};
      const playCount = maxOf(existing.playCount, backupTrack.playCount);
      if (playCount !== undefined && playCount !== existing.playCount) patch.playCount = playCount;
      const lastPlayedAt = maxOf(existing.lastPlayedAt, backupTrack.lastPlayedAt);
      if (lastPlayedAt !== undefined && lastPlayedAt !== existing.lastPlayedAt) {
        patch.lastPlayedAt = lastPlayedAt;
      }
      if (existing.loudnessLufs === undefined && backupTrack.loudnessLufs !== undefined) {
        patch.loudnessLufs = backupTrack.loudnessLufs;
        if (backupTrack.peakDb !== undefined) patch.peakDb = backupTrack.peakDb;
      }
      if (Object.keys(patch).length > 0) plan.trackUpdates.push({ id: existing.id, patch });
      continue;
    }

    // A track imported as loose files lives in this browser's IndexedDB; its
    // audio is not in the file, so a row without sound would only be litter.
    if (backupTrack.sourceFolderId && backupTrack.relativePath) {
      plan.tracksToAdd.push(backupTrack);
    } else {
      plan.skippedTracks += 1;
    }
  }

  for (const playlist of backup.playlists) {
    const existing = playlists.find((candidate) => candidate.id === playlist.id);
    if (!existing) {
      plan.playlistsToAdd.push(playlist);
      continue;
    }
    const trackIds = [...existing.trackIds];
    for (const id of playlist.trackIds) {
      if (!trackIds.includes(id)) trackIds.push(id);
    }
    const changed = trackIds.length !== existing.trackIds.length;
    const newer = playlist.updatedAt > existing.updatedAt;
    if (!changed && !newer) continue;
    plan.playlistUpdates.push({
      ...existing,
      name: newer ? playlist.name : existing.name,
      trackIds,
      createdAt: Math.min(existing.createdAt, playlist.createdAt),
      updatedAt: Math.max(existing.updatedAt, playlist.updatedAt),
    });
  }

  return plan;
}

/**
 * What the restore confirmation states before a single byte is written. The
 * plan already knows what would change; the summary turns it into numbers the
 * user can refuse, and names the lists the file would rename.
 */
export interface RestoreSummary {
  tracksUpdated: number;
  tracksAdded: number;
  tracksSkipped: number;
  playlistsAdded: number;
  playlistsMerged: number;
  /** Existing lists the file would rename, with both names. */
  playlistsRenamed: { id: string; from: string; to: string }[];
  settings: number;
  /** True when the library already matches the file: nothing would be written. */
  empty: boolean;
}

export function summarizeLibraryRestore(input: {
  plan: LibraryRestorePlan;
  playlists: Playlist[];
}): RestoreSummary {
  const { plan, playlists } = input;
  const currentNames = new Map(playlists.map((playlist) => [playlist.id, playlist.name]));
  const playlistsRenamed = plan.playlistUpdates.flatMap((playlist) => {
    const from = currentNames.get(playlist.id);
    return from !== undefined && from !== playlist.name
      ? [{ id: playlist.id, from, to: playlist.name }]
      : [];
  });
  const settings = Object.keys(plan.settings).length;

  return {
    tracksUpdated: plan.trackUpdates.length,
    tracksAdded: plan.tracksToAdd.length,
    tracksSkipped: plan.skippedTracks,
    playlistsAdded: plan.playlistsToAdd.length,
    playlistsMerged: plan.playlistUpdates.length,
    playlistsRenamed,
    settings,
    empty:
      plan.trackUpdates.length === 0 &&
      plan.tracksToAdd.length === 0 &&
      plan.playlistUpdates.length === 0 &&
      plan.playlistsToAdd.length === 0 &&
      settings === 0,
  };
}

/** Applies the plan's playlist half to the current list, order preserved. */
export function applyPlaylistRestore(
  current: Playlist[],
  plan: Pick<LibraryRestorePlan, 'playlistsToAdd' | 'playlistUpdates'>
): Playlist[] {
  const updates = new Map(plan.playlistUpdates.map((playlist) => [playlist.id, playlist]));
  const merged = current.map((playlist) => updates.get(playlist.id) ?? playlist);
  const added = plan.playlistsToAdd.filter(
    (playlist) => !current.some((existing) => existing.id === playlist.id)
  );
  return [...merged, ...added];
}
