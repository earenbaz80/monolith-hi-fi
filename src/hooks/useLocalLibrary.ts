import { Capacitor } from '@capacitor/core';
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HiFiAudioEngine } from '../audio/hifiEngine';
import { useI18n } from '../context/LanguageContext';
import { DEFAULT_TRACKS } from '../data/tracks';
import type { Playlist, RecentPlaybackEntry, Track } from '../types/audio';
import {
  collectFilesFromDirectoryHandle,
  computeFileSignature,
  ensureDirectoryReadPermission,
  extractRootFolderName,
  isAudioFile,
  isLrcFile,
  normalizeRelativePath,
  pickDirectoryHandle,
  supportsDirectoryPicker,
  type ScannedFiles,
} from '../services/libraryFolderScanner';
import {
  coverKeyFor,
  deleteLibraryFolder,
  deleteLocalTrack,
  deleteUnseenLocalTracks,
  loadAllLocalTracks,
  loadCoverBlobByKey,
  loadLibraryFolders,
  loadLocalTrackCover,
  markLocalTracksSeen,
  saveLocalTracksBatch,
  saveLibraryFolder,
  saveLocalTrack,
  saveLocalTrackCover,
  updateLocalTrackMetadata,
  updateLocalTrackMetadataBatch,
  type LibraryFolderRecord,
  type LocalTrackPatch,
} from '../services/localLibraryDb';
import { fileSignaturesMatch } from '../services/fileSignature';
import {
  isSafLibraryEntry,
  isSafLyricsEntry,
  pickSafFolder,
  pruneSafFileCache,
  readSafEmbeddedPicture,
  readSafFile,
  readSafFileHead,
  releaseSafFolder,
  SAF_HEAD_BYTES,
  SAF_TAG_HEAD_BYTES,
  safEntrySignature,
  safFolderAvailable,
  shouldPruneMissingTracks,
  walkSafFolder,
  type SafFolderEntry,
} from '../services/nativeSafFolder';
import {
  beginFileRead,
  endFileRead,
  fileReadsInFlight,
  libraryScanActive,
  setLibraryScanActive,
} from '../services/diskGate';
import type { LibraryRestorePlan } from '../utils/libraryBackup';
import {
  runWithConcurrency,
  yieldToBackground,
  type ImportProgress,
} from '../services/importBatch';
import {
  normalizeLyricsStem,
  pickSidecarByStem,
  resolveLyricsSidecarUpdate,
  selectLyricsSidecarCandidates,
  selectLyricsSidecarRemovals,
  type LyricsSidecarFile,
  type LyricsSidecarPatch,
} from '../services/lyricsSidecar';
import {
  prunePlaylists,
  pruneRecentHistory,
  selectFolderTrackIds,
  selectMissingTrackIds,
} from '../services/libraryCleanup';
import {
  applyRelocations,
  selectFolderRelocations,
  type RelocationFile,
} from '../services/libraryRelocation';
import {
  planPresenceRefresh,
  selectPresenceUpdates,
  type PresenceEntry,
} from '../services/libraryPresence';
import { readRefreshedTrackMetadata } from '../services/localTrackRefresh';
import {
  backfillTrackNumbers as runTrackNumberBackfill,
  type TrackNumberBackfillOutcome,
  type TrackNumberBackfillResult,
} from '../services/trackNumberBackfill';
import { rehydrateLocalTrackSources } from '../services/libraryRehydrator';
import { scanFoldersSequentially, shouldRescanOnFocus } from '../services/libraryRescan';
import { getCachedCover, getCachedLyrics, saveCachedLyrics } from '../services/mediaLookup';
import { persistCoverBlob } from '../services/coverStore';
import {
  detectAudioFormat,
  formatBitDepthLabel,
  formatSampleRateLabel,
  parseAudioFormatHeader,
  readAudioFormat,
  type AudioFormatInfo,
} from '../utils/audioFormat';
import {
  extractAudioMetadata,
  id3TagSpan,
  parseFilenameArtistTitle,
  parseFlacAlbumArtist,
  parseFlacGenre,
  parseFlacTrackNo,
  parseId3Metadata,
  stripLrcTimestamps,
} from '../utils/audioMetadata';
import { measureAudioFileLoudness } from '../utils/loudnessAnalyzer';
import {
  estimateStorageUsage,
  requestPersistentStorage,
  type StorageEstimate,
} from '../utils/platform';
import { countEstimatedDurations, type LibraryHealth } from '../services/libraryHealth';
import { LEGACY_LOCAL_GENRE } from '../utils/legacyGenre';
import { isSameCoverRecord } from '../utils/coverRecord';
import {
  type FileCoverRead,
  type PictureRead,
  coverRepairPatch,
  missingArtResult,
  readPicture,
  showsWrongCover,
} from '../utils/coverRepair';
import {
  ALBUM_COVER_EVIDENCE_SAMPLE,
  decideAlbumCoverLayout,
  folderOf,
  isSameAlbum,
  type AlbumCoverLayout,
} from '../utils/albumCoverLayout';
import { isGenericAlbum } from '../utils/genericNames';
import {
  coverUndoResult,
  snapshotCover,
  type CoverActionResult,
  type CoverScope,
} from '../utils/coverUndo';
import { readLyricsText } from '../utils/textDecoding';
import { useCoverArt } from './useCoverArt';
import { useLyrics } from './useLyrics';

const CURRENT_TRACK_STORAGE_KEY = 'monolith-current-track-v1';
const LIB_SUBFOLDERS_STORAGE_KEY = 'monolith-lib-subfolders-v1';
const LIB_AUTOSCAN_STORAGE_KEY = 'monolith-lib-autoscan-v1';
const LIB_AUTOMETADATA_STORAGE_KEY = 'monolith-lib-autometadata-v1';


/** A patch as track fields: the read flag names a decision, not a field. */
function withoutReadFlag(patch: LocalTrackPatch): LocalTrackPatch {
  const fields = { ...patch };
  delete fields.genreRead;
  return fields;
}

/** Progress of a two-phase SAF scan, shown while it runs. */
/** Rows written per batch while the listing registers files. */
const SAF_REGISTER_BATCH = 200;

/** Tag reads applied per batch: one transaction and one render per batch. */
const SAF_PROMOTE_BATCH = 50;

/**
 * The genre pass waits this long before it opens a file: the first paint, the
 * stored rows and the folders all come first.
 */
const GENRE_REFRESH_DELAY_MS = 20000;

/** Files read per group, then a pause. A big library never runs flat out. */
const GENRE_REFRESH_BATCH = 40;

/** Breathing room between groups, so the deck keeps painting. */
const GENRE_REFRESH_PAUSE_MS = 400;

/**
 * The cover repair comes after the genre pass: a wrong picture can wait, a
 * missing genre is what the grids are built from.
 */
const COVER_REPAIR_DELAY_MS = 35000;

/** Rows put right per group. Each one costs a file read. */
const COVER_REPAIR_BATCH = 10;

/** Breathing room between groups of repairs. */
const COVER_REPAIR_PAUSE_MS = 400;

/** How often an app left idle asks again for a file it could not read. */
const COVER_IDLE_PASS_INTERVAL_MS = 120000;

/**
 * Tag reads in flight during the second pass. Four left the disk and the
 * decoders idle on a 400 file folder; a dozen keeps both busy without a queue
 * of probes waiting behind it, the pass yields at background priority between
 * files and the native copy runs on a thread at priority 1, so the deck keeps
 * painting.
 */
const SAF_TAG_CONCURRENCY = 12;

/**
 * Cover art a tag pass may keep alive. An object URL is never collected while
 * the track holds it, so art in every one of thousands of files would grow the
 * renderer's blob_storage without bound; past this, a track keeps its tags and
 * falls back to the placeholder or the online cover.
 */
const SAF_COVER_BUDGET_BYTES = 64 * 1024 * 1024;

/** What reading one SAF file produces: a patch, not a database write. */
interface SafTrackPromotion {
  id: string;
  patch: LocalTrackPatch;
  coverUrl?: string;
  /** Art the library keeps for the track, whether or not a URL was taken. */
  coverBlob?: Blob;
  /** Bytes held by that cover, so a pass can stop taking new ones. */
  coverBytes?: number;
}

export interface SafScanProgress {
  folderId: string;
  folderName: string;
  /** `listing` registers files, `tags` reads the metadata of the new ones. */
  phase: 'listing' | 'tags';
  done: number;
  total: number;
}

// Read once: the platform cannot change while the app runs.
const DIRECTORY_PICKER_USABLE = supportsDirectoryPicker(Capacitor.getPlatform());

function loadInitialBooleanSetting(key: string, defaultValue: boolean): boolean {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return defaultValue;
}

export interface LocalLibraryOptions {
  engineRef: MutableRefObject<HiFiAudioEngine | null>;
  /** Current track id, owned by the playback hook. */
  currentTrackIdRef: MutableRefObject<string>;
  isPlayingRef: MutableRefObject<boolean>;
  relinkSourcesRef: MutableRefObject<(() => void) | null>;
  folderInputRef: RefObject<HTMLInputElement | null>;
  activePlaylistId: string;
  setPlaylists: Dispatch<SetStateAction<Playlist[]>>;
  setRecentHistory: Dispatch<SetStateAction<RecentPlaybackEntry[]>>;
  /** Output sample rate used to label freshly imported files. */
  sampleRate: number;
  /** Called after a track is deleted so playback can move on. */
  onTrackRemoved: (trackId: string, remaining: Track[]) => void;
  /** Called when the stored current track is found after a reload. */
  onRestoreCurrentTrack: (trackId: string, duration: number) => void;
}

/**
 * Owns the local music library: IndexedDB persistence, linked-folder scanning,
 * rehydration of tracks whose audio lives on disk, and the online cover/lyrics
 * enrichment. It never touches the audio engine except to push freshly measured
 * loudness back into the currently loaded deck.
 */
export function useLocalLibrary({
  engineRef,
  currentTrackIdRef,
  isPlayingRef,
  relinkSourcesRef,
  folderInputRef,
  activePlaylistId,
  setPlaylists,
  setRecentHistory,
  sampleRate,
  onTrackRemoved,
  onRestoreCurrentTrack,
}: LocalLibraryOptions) {
  const { t } = useI18n();
  const knownFileSignaturesRef = useRef<Set<string>>(new Set());
  // Set once the tag reader exists; the startup pass calls it through here.
  const readSafTrackTagsRef = useRef<
    ((folder: LibraryFolderRecord, track: Track, coverBudgetBytes: number) => Promise<SafTrackPromotion | null>) | null
  >(null);
  const pendingLinkFolderIdRef = useRef<string | null>(null);
  const scanDirectoryHandleRef = useRef<
    ((folder: LibraryFolderRecord, requestPermissionIfPrompt: boolean) => Promise<boolean>) | null
  >(null);

  const [tracks, setTracks] = useState<Track[]>(DEFAULT_TRACKS);
  const tracksRef = useRef<Track[]>(tracks);
  tracksRef.current = tracks;

  // The restore pass runs exactly once, so the callbacks are read through refs
  // instead of forcing the effect to re-subscribe.
  const onRestoreCurrentTrackRef = useRef(onRestoreCurrentTrack);
  onRestoreCurrentTrackRef.current = onRestoreCurrentTrack;
  const onTrackRemovedRef = useRef(onTrackRemoved);
  onTrackRemovedRef.current = onTrackRemoved;

  const [libraryFolders, setLibraryFolders] = useState<LibraryFolderRecord[]>([]);
  const libraryFoldersRef = useRef<LibraryFolderRecord[]>(libraryFolders);
  libraryFoldersRef.current = libraryFolders;
  const [isScanningLibrary, setIsScanningLibrary] = useState<boolean>(false);
  /** Disc-number backfill: the counter its button shows while it runs. */
  const [trackNumberBackfillProgress, setTrackNumberBackfillProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [isBackfillingTrackNumbers, setIsBackfillingTrackNumbers] = useState<boolean>(false);
  const [trackNumberBackfillSummary, setTrackNumberBackfillSummary] =
    useState<TrackNumberBackfillResult | null>(null);
  const isScanningLibraryRef = useRef<boolean>(isScanningLibrary);
  isScanningLibraryRef.current = isScanningLibrary;
  /** Last automatic pass (startup or focus); throttles the focus rescan. */
  const lastAutoScanAtRef = useRef<number>(0);
  /** Linked folders whose read permission could not be restored automatically. */
  const [libraryPermissionPending, setLibraryPermissionPending] = useState<boolean>(false);
  /**
   * Real file edits held back because a single pass found too many to reread
   * silently; the library panel asks before touching their metadata.
   */
  const [bulkRefreshEntries, setBulkRefreshEntries] = useState<PresenceEntry[]>([]);
  const bulkRefreshEntriesRef = useRef<PresenceEntry[]>(bulkRefreshEntries);
  bulkRefreshEntriesRef.current = bulkRefreshEntries;
  /** Progress of the folder import, or null when nothing is being imported. */
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  /**
   * Two-phase SAF scan in flight. Listing registers files without reading a
   * byte, so it is fast; the tag pass is the slow part and needs a counter.
   */
  const [safScanProgress, setSafScanProgress] = useState<SafScanProgress | null>(null);
  const importCancelledRef = useRef<boolean>(false);
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(() =>
    loadInitialBooleanSetting(LIB_SUBFOLDERS_STORAGE_KEY, true)
  );
  const includeSubfoldersRef = useRef<boolean>(includeSubfolders);
  includeSubfoldersRef.current = includeSubfolders;
  const [autoScanFolders, setAutoScanFolders] = useState<boolean>(() =>
    loadInitialBooleanSetting(LIB_AUTOSCAN_STORAGE_KEY, true)
  );
  const autoScanFoldersRef = useRef<boolean>(autoScanFolders);
  autoScanFoldersRef.current = autoScanFolders;
  const [autoFetchMetadata, setAutoFetchMetadata] = useState<boolean>(() =>
    loadInitialBooleanSetting(LIB_AUTOMETADATA_STORAGE_KEY, true)
  );
  const autoFetchMetadataRef = useRef<boolean>(autoFetchMetadata);
  autoFetchMetadataRef.current = autoFetchMetadata;

  // The cover hook asks how an album groups its picture when an action starts.
  // The probe needs the files and lives further down, so it is reached here.
  const prepareAlbumCoverLayoutRef = useRef<
    ((track: Track) => Promise<AlbumCoverLayout>) | null
  >(null);
  const prepareAlbumCoverLayout = useCallback(
    async (track: Track) => (await prepareAlbumCoverLayoutRef.current?.(track)) ?? 'per-artist',
    []
  );

  // The deferred cover repair runs from the startup effect, which is above the
  // action itself, so the action is reached through a ref.
  const restoreFileCoverRef = useRef<
    ((trackId: string, scope?: CoverScope) => Promise<CoverActionResult>) | null
  >(null);
  // One cover pass at a time: the startup one and the idle one share this.
  const coverPassBusyRef = useRef(false);

  // Cover art and lyrics keep their own loading/error state; they only need the
  // track list and its setter, so they live in their own hooks.
  const {
    downloadingCoverIds,
    isBatchDownloadingCovers,
    coverErrors,
    fetchCoverForTrack,
    handleDownloadTrackCover,
    handleReplaceTrackCover,
    handleDownloadAllMissingCovers,
  } = useCoverArt({ tracks, setTracks, prepareAlbum: prepareAlbumCoverLayout });

  const {
    lyricsLoadingIds,
    lyricsErrors,
    autoSearchedLyricsIdsRef,
    fetchLyricsForTrack,
    enqueueLyricsPrefetch,
    isBatchDownloadingLyrics,
    handleDownloadAllMissingLyrics,
  } = useLyrics({ tracks, setTracks });

  // Settings persist in effects, so the toggles stay pure updaters.
  useEffect(() => {
    try {
      localStorage.setItem(LIB_SUBFOLDERS_STORAGE_KEY, String(includeSubfolders));
    } catch {
      // ignore storage errors
    }
  }, [includeSubfolders]);

  useEffect(() => {
    try {
      localStorage.setItem(LIB_AUTOSCAN_STORAGE_KEY, String(autoScanFolders));
    } catch {
      // ignore storage errors
    }
  }, [autoScanFolders]);

  useEffect(() => {
    try {
      localStorage.setItem(LIB_AUTOMETADATA_STORAGE_KEY, String(autoFetchMetadata));
    } catch {
      // ignore storage errors
    }
  }, [autoFetchMetadata]);

  const handleToggleIncludeSubfolders = useCallback(() => {
    setIncludeSubfolders((prev) => !prev);
  }, []);

  const handleToggleAutoScanFolders = useCallback(() => {
    setAutoScanFolders((prev) => !prev);
  }, []);

  const handleToggleAutoFetchMetadata = useCallback(() => {
    setAutoFetchMetadata((prev) => !prev);
  }, []);

  useEffect(() => {
    const folderInput = folderInputRef.current;
    if (!folderInput) return;
    if (DIRECTORY_PICKER_USABLE) {
      folderInput.setAttribute('webkitdirectory', '');
      folderInput.setAttribute('directory', '');
    } else {
      // Android's document picker cannot return a folder, so the fallback asks
      // for the audio files themselves instead of for a directory.
      folderInput.removeAttribute('webkitdirectory');
      folderInput.removeAttribute('directory');
    }
  }, [folderInputRef]);

  // Persist currentTrackId and hydrate local audio files from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    // Keep the music library out of automatic storage eviction.
    void requestPersistentStorage();
    void (async () => {
      const restored = await loadAllLocalTracks();
      if (cancelled) {
        restored.forEach((trk) => {
          if (trk.objectUrl) URL.revokeObjectURL(trk.objectUrl);
          if (trk.coverUrl && trk.coverUrl.startsWith('blob:')) URL.revokeObjectURL(trk.coverUrl);
        });
        return;
      }

      // Rows the migration below clears: their tags are reread once the folders
      // are loaded, so their real genre comes back without a scan.
      const legacyGenreTracks: Track[] = [];

      if (restored.length > 0) {
        restored.forEach((trk) => {
          if (trk.fileSignature) {
            knownFileSignaturesRef.current.add(trk.fileSignature);
          }
        });

        setTracks((prev) => {
          const existingIds = new Set(prev.map((trk) => trk.id));
          const uniqueRestored = restored.filter((trk) => !existingIds.has(trk.id));
          if (uniqueRestored.length === 0) {
            restored.forEach((trk) => {
              if (trk.objectUrl) URL.revokeObjectURL(trk.objectUrl);
              if (trk.coverUrl && trk.coverUrl.startsWith('blob:')) URL.revokeObjectURL(trk.coverUrl);
            });
            return prev;
          }
          return [
            ...prev,
            ...uniqueRestored.map((trk, i) => ({
              ...trk,
              indexLabel: String(prev.length + i + 1).padStart(2, '0'),
            })),
          ];
        });

        // Rows imported before the genre was read carry the old fixed genre.
        // Clear it in memory now, so the genre grid stops showing a card the
        // files never named, but write nothing yet: the tag pass below brings
        // the real genre and writes both changes in the same small batch.
        // Opening the app no longer writes thousands of rows.
        const legacyGenre = restored.filter((trk) => trk.genre === LEGACY_LOCAL_GENRE);
        legacyGenreTracks.push(...legacyGenre);
        if (legacyGenre.length > 0) {
          const legacyIds = new Set(legacyGenre.map((trk) => trk.id));
          setTracks((prev) =>
            prev.map((trk) => {
              if (!legacyIds.has(trk.id)) return trk;
              return trk.nativeDocumentId
                ? { ...trk, genre: '', tagStatus: 0 as const }
                : { ...trk, genre: '' };
            })
          );
        }

        // A row whose file carries a different picture than the one it shows is
        // wrong, and no one has to notice it: the art inside the file came with
        // the music. The rows that prove it already (a key read from the file)
        // are repaired in small groups once the app has settled, each with an
        // undo of its own. A file whose picture was never read, or that has
        // none, is left alone: there is nothing to compare it with.
        const wrongCovers = restored.filter(showsWrongCover);
        if (wrongCovers.length > 0) {
          coverPassBusyRef.current = true;
          void (async () => {
            try {
              await new Promise((resolve) =>
                window.setTimeout(resolve, COVER_REPAIR_DELAY_MS)
              );
              if (cancelled || !safFolderAvailable()) return;
              for (let index = 0; index < wrongCovers.length; index += COVER_REPAIR_BATCH) {
                if (cancelled || document.visibilityState === 'hidden') return;
                const chunk = wrongCovers.slice(index, index + COVER_REPAIR_BATCH);
                for (const trk of chunk) {
                  if (cancelled) return;
                  while (libraryScanActive()) {
                    if (cancelled) return;
                    await new Promise((resolve) => window.setTimeout(resolve, 300));
                  }
                  const result = await restoreFileCoverRef.current?.(trk.id, 'track');
                  // A file read with no picture settles the row: the download is
                  // the only art there is. A failed read settles nothing, so the
                  // next start asks that file again. The patch names the check
                  // alone: the cover stays as it is.
                  const patch = coverRepairPatch(result);
                  if (!patch) continue;
                  void updateLocalTrackMetadata(trk.id, patch);
                  setTracks((prev) =>
                    prev.map((entry) =>
                      entry.id === trk.id ? { ...entry, ...patch } : entry
                    )
                  );
                }
                await new Promise((resolve) =>
                  window.setTimeout(resolve, COVER_REPAIR_PAUSE_MS)
                );
              }
            } finally {
              coverPassBusyRef.current = false;
            }
          })();
        }

        // Tracks whose cover was cached only as a remote URL (from before the
        // blob cache existed) get their bytes pulled once so the library still
        // shows them offline. Failures stay quiet: the next start retries.
        const remoteOnlyCovers = restored.filter((trk) =>
          /^https?:\/\//i.test(trk.coverUrl ?? '')
        );
        void (async () => {
          for (const trk of remoteOnlyCovers) {
            if (cancelled) return;
            // The scan owns the disk while it runs: its batches and its read
            // of every file would make this write wait most of a second.
            while (libraryScanActive() || fileReadsInFlight()) {
              if (cancelled) return;
              await new Promise((resolve) => window.setTimeout(resolve, 250));
            }
            await persistCoverBlob(trk.id, trk.coverUrl as string);
          }
        })();

        try {
          const savedId = localStorage.getItem(CURRENT_TRACK_STORAGE_KEY);
          const matched = savedId ? restored.find((trk) => trk.id === savedId) : undefined;
          if (matched && !isPlayingRef.current) {
            onRestoreCurrentTrackRef.current(matched.id, matched.duration);
          }
        } catch {
          // ignore storage errors
        }
      }

      const savedFolders = await loadLibraryFolders();
      if (cancelled) return;
      setLibraryFolders(savedFolders);

      // The rows cleared above carry no genre now. Empty is honest, but it
      // leaves the genre grid with one card for the whole library, so the
      // files that still exist are read again in small groups, with a pause
      // between them, and only once the app has settled: a big library must not
      // turn its first seconds into disk work. A row the pass does not reach
      // keeps the old marker in the database and comes back on the next start.
      const readTags = readSafTrackTagsRef.current;
      if (legacyGenreTracks.length > 0) {
        void (async () => {
          await new Promise((resolve) => window.setTimeout(resolve, GENRE_REFRESH_DELAY_MS));
          if (cancelled) return;

          const foldersById = new Map(savedFolders.map((entry) => [entry.id, entry]));
          let batch: SafTrackPromotion[] = [];
          const flush = async (): Promise<void> => {
            if (batch.length === 0) return;
            const done = batch;
            batch = [];
            await updateLocalTrackMetadataBatch(
              done.map((promotion) => ({ id: promotion.id, patch: promotion.patch }))
            );
            const byId = new Map(done.map((promotion) => [promotion.id, promotion]));
            setTracks((prev) =>
              prev.map((trk) => {
                const promotion = byId.get(trk.id);
                return promotion ? { ...trk, ...withoutReadFlag(promotion.patch) } : trk;
              })
            );
          };

          // A browser import has no file to read: the cleared genre is the
          // answer, and writing it takes one small batch.
          const plain = legacyGenreTracks.filter((trk) => !trk.nativeDocumentId);
          for (let index = 0; index < plain.length; index += GENRE_REFRESH_BATCH) {
            if (cancelled) return;
            await updateLocalTrackMetadataBatch(
              plain
                .slice(index, index + GENRE_REFRESH_BATCH)
                // No file to read: the cleared genre is the final answer.
                .map((trk) => ({ id: trk.id, patch: { genre: '', genreRead: true } }))
            );
          }

          if (!readTags || !safFolderAvailable()) return;
          const readable = legacyGenreTracks.filter((trk) => trk.nativeDocumentId);
          for (let index = 0; index < readable.length; index += GENRE_REFRESH_BATCH) {
            // Hidden or gone: stop here. The rest keeps the marker for the
            // next start instead of reading files nobody is looking at.
            if (cancelled || document.visibilityState === 'hidden') return;
            const chunk = readable.slice(index, index + GENRE_REFRESH_BATCH);
            await runWithConcurrency({
              items: chunk,
              concurrency: Math.min(chunk.length, 4),
              run: async (trk) => {
                if (cancelled) return;
                const folder = trk.sourceFolderId ? foldersById.get(trk.sourceFolderId) : undefined;
                if (!folder?.nativeTreeUri) return;
                await yieldToBackground();
                // A zero budget keeps every picture out of this pass.
                const promotion = await readTags(folder, trk, 0);
                if (!promotion) return;
                batch.push(promotion);
                if (batch.length >= SAF_PROMOTE_BATCH) await flush();
              },
            });
            await flush();
            await new Promise((resolve) => window.setTimeout(resolve, GENRE_REFRESH_PAUSE_MS));
          }
        })();
      }

      // Tracks imported from a linked folder keep no audio copy: reattach them
      // to their files while the stored handle still has read permission.
      const sourceLess = restored.filter((trk) => trk.sourceType === 'file' && !trk.objectUrl);
      if (sourceLess.length > 0) {
        await rehydrateLocalTrackSources(sourceLess, savedFolders, (trackId, objectUrl) => {
          setTracks((prev) =>
            prev.map((trk) => (trk.id === trackId ? { ...trk, objectUrl } : trk))
          );
        });
      }
      if (cancelled) return;

      const startupFolders = savedFolders.filter(
        (f) => f.kind === 'handle' && f.handle
      );
      if (autoScanFoldersRef.current && startupFolders.length > 0) {
        setIsScanningLibrary(true);
        try {
          // Asking is deliberate: the browser shows its own permission prompt,
          // and whatever stays blocked surfaces as `libraryPermissionPending`
          // instead of leaving the user with a silently stale library.
          const summary = await scanFoldersSequentially({
            folders: startupFolders,
            requestPermissionIfPrompt: true,
            scan: async (folder, requestPermissionIfPrompt) =>
              scanDirectoryHandleRef.current
                ? scanDirectoryHandleRef.current(folder, requestPermissionIfPrompt)
                : false,
          });
          if (!cancelled) {
            setLibraryPermissionPending(summary.blocked > 0);
          }
        } finally {
          lastAutoScanAtRef.current = Date.now();
          if (!cancelled) {
            setIsScanningLibrary(false);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isPlayingRef]);

  // A file that could not be read keeps its row waiting, and the startup pass
  // only tries it once per launch. An app left idle takes a small group every
  // couple of minutes instead, so a pending row does not wait for a restart.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (coverPassBusyRef.current) return;
      if (document.visibilityState === 'hidden') return;
      if (isPlayingRef.current) return;
      if (libraryScanActive() || fileReadsInFlight()) return;
      const pending = tracksRef.current
        .filter(showsWrongCover)
        .slice(0, COVER_REPAIR_BATCH);
      if (pending.length === 0) return;
      coverPassBusyRef.current = true;
      void (async () => {
        try {
          for (const trk of pending) {
            if (document.visibilityState === 'hidden') return;
            const result = await restoreFileCoverRef.current?.(trk.id, 'track');
            const patch = coverRepairPatch(result);
            if (!patch) continue;
            void updateLocalTrackMetadata(trk.id, patch);
            setTracks((prev) =>
              prev.map((entry) =>
                entry.id === trk.id ? { ...entry, ...patch } : entry
              )
            );
          }
        } finally {
          coverPassBusyRef.current = false;
        }
      })();
    }, COVER_IDLE_PASS_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Local files whose folder is no longer linked: they need a rescan to play.
  // A file that is merely not loaded into this session is not one of them, and
  // missing files are excluded too: no permission grants those back.
  const linkedFolderIds = useMemo(
    () => new Set(libraryFolders.map((folder) => folder.id)),
    [libraryFolders]
  );
  const pendingSourceCount = useMemo(
    () =>
      tracks.filter(
        (t) =>
          t.sourceType === 'file' &&
          !t.sourceMissing &&
          (!t.sourceFolderId || !linkedFolderIds.has(t.sourceFolderId))
      ).length,
    [linkedFolderIds, tracks]
  );

  /**
   * Art for the tracks the interface is showing right now.
   *
   * The library keeps one copy of each picture, and a cover becomes an object
   * URL only when a row or the deck asks for it: restoring fourteen thousand of
   * them at launch is the memory bill that used to kill the renderer.
   */
  const revealedCoverIdsRef = useRef(new Set<string>());
  const revealingCoverIdsRef = useRef(new Set<string>());
  // Covers read while the rows are being shown wait for the reads to stop:
  // a cover write that lands next to a file read holds the page for ~0.8 s.
  const pendingCoverSavesRef = useRef(new Map<string, Blob>());
  const coverSaveTimerRef = useRef<number | undefined>(undefined);
  const queueCoverSave = useCallback((id: string, blob: Blob) => {
    pendingCoverSavesRef.current.set(id, blob);
    if (coverSaveTimerRef.current) window.clearTimeout(coverSaveTimerRef.current);
    coverSaveTimerRef.current = window.setTimeout(function savePending() {
      // A read still in flight means the disk is busy: wait for it to land.
      if (
        revealingCoverIdsRef.current.size > 0 ||
        fileReadsInFlight() ||
        libraryScanActive()
      ) {
        coverSaveTimerRef.current = window.setTimeout(savePending, 300);
        return;
      }
      const pending = [...pendingCoverSavesRef.current.entries()];
      pendingCoverSavesRef.current.clear();
      void (async () => {
        for (const [trackId, picture] of pending) {
          await saveLocalTrackCover(trackId, picture);
        }
      })();
    }, 1500);
  }, []);
  const revealLocalCovers = useCallback((ids: string[]) => {
    for (const id of ids) {
      if (revealedCoverIdsRef.current.has(id) || revealingCoverIdsRef.current.has(id)) continue;
      const track = tracksRef.current.find((trk) => trk.id === id);
      if (!track || track.coverUrl || track.sourceType !== 'file') continue;
      revealingCoverIdsRef.current.add(id);
      void (async () => {
        try {
          let blob = await loadLocalTrackCover(id);
          if (!blob) {
            const folder = libraryFoldersRef.current.find(
              (entry) => entry.id === track.sourceFolderId
            );
            if (!folder?.nativeTreeUri || !track.nativeDocumentId || !track.fileName) return;
            blob = await readSafEmbeddedPicture(folder.nativeTreeUri, {
              documentId: track.nativeDocumentId,
              name: track.fileName,
            }).catch(() => null);
            if (!blob) {
              // The file really has no art: asking again on every render would
              // cost a native read per row, so this one is settled.
              revealedCoverIdsRef.current.add(id);
              return;
            }
            queueCoverSave(id, blob);
          }
          revealedCoverIdsRef.current.add(id);
          const coverUrl = URL.createObjectURL(blob);
          setTracks((prev) =>
            prev.map((trk) =>
              trk.id === id ? { ...trk, coverUrl, coverSource: 'local' as const } : trk
            )
          );
        } catch {
          // A file with no art stays without one; the next visit retries.
        } finally {
          revealingCoverIdsRef.current.delete(id);
        }
      })();
    }
  }, []);

  /**
   * The picture the file itself carries, or why there is none.
   *
   * "No picture" and "the file could not be read" are different answers: the
   * first one settles the row, the second one has to be asked again.
   */
  const readFileCoverBlob = useCallback(async (trk: Track): Promise<PictureRead> => {
    const folder = trk.sourceFolderId
      ? libraryFoldersRef.current.find((entry) => entry.id === trk.sourceFolderId)
      : undefined;
    const treeUri = folder?.nativeTreeUri;
    const documentId = trk.nativeDocumentId;
    const name = trk.fileName;
    if (treeUri && documentId && name) {
      return readPicture(() => readSafEmbeddedPicture(treeUri, { documentId, name }));
    }
    // A file from a browser folder has no tree URI: its own bytes still carry
    // the tags, so the picture comes out of the loaded file. Without them the
    // bytes are not available yet, which is a read that has to wait.
    const objectUrl = trk.objectUrl;
    if (!objectUrl) return { status: 'error' };
    return readPicture(async () => {
      const body = await fetch(objectUrl).then((res) => res.blob());
      const meta = await extractAudioMetadata(
        new File([body], trk.fileName ?? 'audio', { type: body.type })
      );
      return meta.coverBlob ?? null;
    });
  }, []);

  /** The same read, plus the key that names the picture in the cover store. */
  const readFileCover = useCallback(
    async (trk: Track): Promise<FileCoverRead> => {
      const read = await readFileCoverBlob(trk);
      if (read.status !== 'art') return read;
      return { status: 'art', blob: read.blob, key: await coverKeyFor(read.blob) };
    },
    [readFileCoverBlob]
  );

  /** Files already asked for a picture, so a missing one is not read twice. */
  const artProbeAttemptedRef = useRef<Set<string>>(new Set());

  /** Remembers the picture a file carries, so the album can be decided later. */
  const storeArtKey = useCallback(
    (trackId: string, key: string) => {
      void updateLocalTrackMetadata(trackId, { artKey: key });
      setTracks((prev) =>
        prev.map((row) => (row.id === trackId ? { ...row, artKey: key } : row))
      );
    },
    [setTracks]
  );

  /**
   * Asks the files of an album how they group their picture.
   *
   * Only a mixed-owner album sitting in one shared folder can turn out to be a
   * disc, so that is the only case that reads files. Each read leaves the
   * picture key on the row, and the next visit answers from the library.
   */
  const ensureAlbumCoverLayout = useCallback(
    async (trk: Track): Promise<AlbumCoverLayout> => {
      if (isGenericAlbum(trk.album)) return 'per-artist';
      const albumTracks = tracksRef.current.filter(
        (entry) => entry.sourceType === 'file' && isSameAlbum(entry, trk)
      );
      const evidence = (keys: ReadonlyMap<string, string | undefined>) =>
        albumTracks.map((entry) => ({
          artist: entry.artist,
          albumArtist: entry.albumArtist,
          root: entry.sourceFolderId,
          folder: folderOf(entry.relativePath) ?? '',
          artKey: keys.get(entry.id),
        }));

      const known = new Map(albumTracks.map((entry) => [entry.id, entry.artKey]));
      // Scattered files, two roots or no folder already said per artist: the
      // embedded picture cannot change that, so no file is read for nothing.
      if (decideAlbumCoverLayout(evidence(known)) === 'per-artist') return 'per-artist';
      if (albumTracks.every((entry) => entry.artKey)) return 'disc';

      // The folder says disc. Before trusting it, read a few pictures: two
      // different ones in that folder mean each artist kept its own rip.
      const pending = albumTracks
        .filter((entry) => !entry.artKey && !artProbeAttemptedRef.current.has(entry.id))
        .slice(0, ALBUM_COVER_EVIDENCE_SAMPLE);
      for (const entry of pending) {
        artProbeAttemptedRef.current.add(entry.id);
        const art = await readFileCover(entry);
        if (art.status !== 'art') continue;
        known.set(entry.id, art.key);
        storeArtKey(entry.id, art.key);
      }
      return decideAlbumCoverLayout(evidence(known));
    },
    [readFileCover, storeArtKey]
  );

  prepareAlbumCoverLayoutRef.current = ensureAlbumCoverLayout;

  /**
   * The rows a cover action reaches: the track itself, or the whole disc when
   * the files said the album is one disc. A record that groups per artist, and
   * an album with no real name, stay on the record (album plus its owner).
   */
  const coverActionTargets = useCallback(
    (trackId: string, scope: CoverScope, layout: AlbumCoverLayout): Track[] => {
      const all = tracksRef.current;
      const source = all.find((trk) => trk.id === trackId);
      if (!source) return [];
      if (scope !== 'record') return [source];
      if (isGenericAlbum(source.album) || layout === 'per-artist') {
        return all.filter((trk) => isSameCoverRecord(source, trk));
      }
      return all.filter((trk) => trk.sourceType === 'file' && isSameAlbum(trk, source));
    },
    []
  );

  /**
   * Puts the file's own picture back on a track, or on every file of its disc.
   *
   * Each file is asked for its own art, because on a compilation every track is
   * its own file with its own picture. A file that carries none takes the first
   * picture the disc did offer, so the disc never ends up half bare.
   */
  const handleRestoreFileCover = useCallback(
    async (trackId: string, scope: CoverScope = 'track'): Promise<CoverActionResult> => {
      const source = tracksRef.current.find((trk) => trk.id === trackId);
      if (!source) return 'nothing';
      const layout = await ensureAlbumCoverLayout(source);
      const targets = coverActionTargets(trackId, scope, layout);
      if (targets.length === 0) return 'nothing';

      const own: FileCoverRead[] = [];
      for (const trk of targets) own.push(await readFileCover(trk));
      const shared = own.find((read): read is Extract<FileCoverRead, { status: 'art' }> =>
        read.status === 'art'
      ) ?? null;
      if (!shared) return missingArtResult(own);

      for (let index = 0; index < targets.length; index++) {
        const trk = targets[index];
        const ownRead = own[index];
        const { blob, key } = ownRead.status === 'art' ? ownRead : shared;
        // Nothing to write when the row already shows exactly this picture.
        if (trk.localCoverKey === key && trk.coverSource === 'local') continue;
        const coverUndo = snapshotCover(trk) ?? {};
        // The bytes are already under this key: opening a write transaction
        // for them only makes the next reader wait for the store.
        if (trk.localCoverKey !== key) await saveLocalTrackCover(trk.id, blob);
        void updateLocalTrackMetadata(trk.id, {
          coverSource: 'local',
          coverRemoteUrl: null,
          coverKey: key,
          artKey: key,
          coverUndo,
        });
        const coverUrl = URL.createObjectURL(blob);
        if (trk.coverUrl?.startsWith('blob:')) URL.revokeObjectURL(trk.coverUrl);
        setTracks((prev) =>
          prev.map((entry) =>
            entry.id === trk.id
              ? {
                  ...entry,
                  coverUrl,
                  coverSource: 'local' as const,
                  localCoverKey: key,
                  artKey: key,
                  coverUndo,
                }
              : entry
          )
        );
      }
      return 'ok';
    },
    [coverActionTargets, ensureAlbumCoverLayout, readFileCover, setTracks]
  );

  restoreFileCoverRef.current = handleRestoreFileCover;

  /**
   * Swaps the picture a row shows with the one it had before the last change.
   * The swap is symmetric: undoing an undo puts the change back.
   */
  const handleUndoCoverChange = useCallback(
    async (trackId: string, scope: CoverScope = 'track'): Promise<CoverActionResult> => {
      const source = tracksRef.current.find((trk) => trk.id === trackId);
      if (!source) return 'nothing';
      const layout = await ensureAlbumCoverLayout(source);
      const targets = coverActionTargets(trackId, scope, layout).filter((trk) => trk.coverUndo);
      if (targets.length === 0) return 'nothing';

      for (const trk of targets) {
        const undo = trk.coverUndo ?? {};
        const blob = undo.key ? await loadCoverBlobByKey(undo.key) : null;
        const next = coverUndoResult(trk, Boolean(blob));
        if (!next) continue;
        const coverUrl =
          next.coverKey && blob ? URL.createObjectURL(blob) : (next.coverRemoteUrl ?? undefined);
        if (trk.coverUrl?.startsWith('blob:')) URL.revokeObjectURL(trk.coverUrl);
        void updateLocalTrackMetadata(trk.id, next);
        setTracks((prev) =>
          prev.map((entry) =>
            entry.id === trk.id
              ? {
                  ...entry,
                  coverUrl,
                  coverSource: next.coverSource,
                  localCoverKey: next.coverKey ?? undefined,
                  coverOrigin: 'user' as const,
                  coverUndo: next.coverUndo,
                }
              : entry
          )
        );
      }
      return 'ok';
    },
    [coverActionTargets, ensureAlbumCoverLayout, setTracks]
  );

  /** Tracks the last rescan could not find; they can be dropped in one step. */
  const missingTrackIds = useMemo(() => selectMissingTrackIds(tracks), [tracks]);

  // Failures the import cannot show in place: refused writes, a quota about to
  // run out and files whose header never loaded. Counted, never thrown away.
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimate | null>(null);
  const [writeFailureCount, setWriteFailureCount] = useState(0);

  const refreshLibraryHealth = useCallback(async () => {
    setStorageEstimate(await estimateStorageUsage());
  }, []);

  useEffect(() => {
    void refreshLibraryHealth();
  }, [refreshLibraryHealth, tracks.length]);

  const libraryHealth = useMemo<LibraryHealth>(
    () => ({
      storage: storageEstimate,
      writeFailures: writeFailureCount,
      estimatedDurations: countEstimatedDurations(tracks),
    }),
    [storageEstimate, writeFailureCount, tracks]
  );


  const handleFilesSelected = useCallback(
    async (
      filesInput: FileList | File[],
      options?: {
        sourceFolderId?: string;
        folderName?: string;
        /** Paths relative to a linked directory handle, enabling relinking. */
        relativePaths?: Map<File, string>;
        /** True when the files come from a persisted directory handle. */
        linkedHandle?: boolean;
      }
    ): Promise<{ added: number; matched: number }> => {
      const allFiles = Array.from(filesInput);
      const lrcFiles = allFiles.filter(isLrcFile);
      const audioFiles = allFiles.filter(isAudioFile);

      // Path of a sidecar relative to the folder root: it is remembered so a
      // later scan can tell where the lyrics came from.
      const relativePathOfFile = (file: File): string | undefined => {
        const scannedPath = options?.relativePaths?.get(file);
        if (scannedPath) return normalizeRelativePath(scannedPath);
        const webkitPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
        if (webkitPath) return normalizeRelativePath(webkitPath.split('/').slice(1).join('/'));
        return undefined;
      };

      const parsedLrcs = await Promise.all(
        lrcFiles.map(async (file) => ({
          stem: normalizeLyricsStem(file.name),
          // Downloaded .lrc files are often Windows-1252: `file.text()` would
          // turn every accent into U+FFFD.
          raw: await readLyricsText(file),
          file,
        }))
      );

      if (parsedLrcs.length > 0 && audioFiles.length === 0) {
        // Standalone .lrc import: attach to matching track or current active track
        const activeTrackId = currentTrackIdRef.current;
        setTracks((prev) =>
          prev.map((trk) => {
            const trkStem = normalizeLyricsStem(trk.title);
            const matched =
              pickSidecarByStem(trkStem, parsedLrcs, (lrc) => lrc.stem) ??
              (parsedLrcs.length === 1 && trk.id === activeTrackId ? parsedLrcs[0] : undefined);
            if (!matched) return trk;
            const plain = stripLrcTimestamps(matched.raw);
            saveCachedLyrics(trk.artist, trk.title, plain, matched.raw);
            if (trk.sourceType === 'file') {
              void updateLocalTrackMetadata(trk.id, {
                syncedLyrics: matched.raw,
                lyrics: plain,
                lyricsSource: 'offline',
              });
            }
            return {
              ...trk,
              syncedLyrics: matched.raw,
              lyrics: plain,
              lyricsSource: 'offline',
            };
          })
        );
      }

      if (audioFiles.length === 0) {
        return { added: 0, matched: 0 };
      }

      const batchSeen = new Set<string>();
      const filesToImport: { file: File; sig: string }[] = [];
      let matchedExisting = 0;

      for (const file of audioFiles) {
        const sig = computeFileSignature(file);
        const scannedPath = options?.relativePaths?.get(file);
        const relativePathKey = scannedPath ? normalizeRelativePath(scannedPath) : '';
        // Within a linked folder the path is the identity, so two files with
        // the same name in different albums are no longer mistaken for one.
        const identityKey = `${options?.sourceFolderId ?? ''}::${relativePathKey || sig}`;

        if (batchSeen.has(identityKey)) {
          matchedExisting += 1;
          continue;
        }
        batchSeen.add(identityKey);

        const knownTracks = tracksRef.current;
        // An edited file keeps its path and must not be imported again: the
        // presence pass refreshes that track in place.
        const samePath =
          Boolean(relativePathKey) &&
          knownTracks.some(
            (trk) =>
              trk.sourceFolderId === options?.sourceFolderId &&
              Boolean(trk.relativePath) &&
              normalizeRelativePath(trk.relativePath ?? '') === relativePathKey
          );
        // Identity by signature, including legacy `name::size` records.
        const sameSignature = knownTracks.some(
          (trk) =>
            trk.sourceType === 'file' &&
            Boolean(trk.fileSignature) &&
            (trk.sourceFolderId === options?.sourceFolderId || !trk.sourceFolderId) &&
            fileSignaturesMatch(trk.fileSignature, sig)
        );
        // Tracks imported before signatures existed only carry the file name.
        const legacyByName = knownTracks.some(
          (trk) =>
            trk.sourceType === 'file' &&
            !trk.fileSignature &&
            !trk.relativePath &&
            trk.notes.includes(`(${file.name})`)
        );

        if (samePath || sameSignature || legacyByName) {
          matchedExisting += 1;
          continue;
        }

        filesToImport.push({ file, sig });
        knownFileSignaturesRef.current.add(sig);
      }

      let addedCount = 0;

      // One closure per file instead of one running promise: the runner below
      // decides how many probes are in flight, reports progress and can stop.
      const importTasks = filesToImport.map(({ file, sig }, offset) => () => {
        return new Promise<void>((resolve) => {
            const objectUrl = URL.createObjectURL(file);
            const tempAudio = new Audio(objectUrl);

            const parsedName = parseFilenameArtistTitle(file.name);
            const fileStem = normalizeLyricsStem(file.name);
            const scannedPath = options?.relativePaths?.get(file);
            const webkitPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
            // Path relative to the folder root (a webkit path includes the root).
            const relativePath = scannedPath
              ? normalizeRelativePath(scannedPath)
              : webkitPath
                ? normalizeRelativePath(webkitPath.split('/').slice(1).join('/'))
                : undefined;
            // The same pairing rule the rescan uses, so whatever is attached
            // here can later be refreshed or cleared by a scan.
            const matchingLrc = pickSidecarByStem(fileStem, parsedLrcs, (lrc) => lrc.stem);
            const matchingLrcPath = matchingLrc ? relativePathOfFile(matchingLrc.file) : undefined;
            let settled = false;

            const finish = () => {
              if (!settled) {
                settled = true;
                resolve();
              }
            };

            // The probe element only reads metadata. Once it succeeded the object
            // URL belongs to the imported track: detaching the probe with
            // src = '' fires its own 'error', which must not revoke that URL or
            // the track would be silently unplayable for the whole session.
            let urlBelongsToTrack = false;

            const releaseProbe = () => {
              if (urlBelongsToTrack) return;
              URL.revokeObjectURL(objectUrl);
              tempAudio.src = '';
            };

            const fallbackTimer = window.setTimeout(() => {
              releaseProbe();
              finish();
            }, 5000);

            const handleProbeError = () => {
              window.clearTimeout(fallbackTimer);
              releaseProbe();
              finish();
            };

            tempAudio.addEventListener('error', handleProbeError);

            tempAudio.addEventListener('loadedmetadata', () => {
              window.clearTimeout(fallbackTimer);
              const hasDuration = isFinite(tempAudio.duration) && tempAudio.duration > 0;
              // The placeholder keeps the player usable, but it is not the real
              // length: the track is flagged so the library can say so.
              const dur = hasDuration ? tempAudio.duration : 180;
              urlBelongsToTrack = true;
              tempAudio.removeEventListener('error', handleProbeError);
              tempAudio.src = '';
              const newId = `local-${Date.now()}-${offset}-${Math.random().toString(36).slice(2, 6)}`;

              void Promise.all([extractAudioMetadata(file), readAudioFormat(file)])
                .then(([meta, formatInfo]) => {
                  // The header is the only source of truth for the rate and depth:
                  // the decoder below reports the device rate, not the file's.
                  const format = formatInfo?.format ?? detectAudioFormat(file.name);
                  const nativeRate = formatInfo?.sampleRate ?? null;
                  const sampleRateLabel =
                    formatSampleRateLabel(nativeRate) ?? `${Math.round(sampleRate / 1000)} kHz`;
                  const bitDepthLabel = formatBitDepthLabel(formatInfo);
                  const title = (meta.title || parsedName.title).toUpperCase();
                  const artist = (meta.artist || parsedName.artist || 'ARCHIVO LOCAL').toUpperCase();
                  const album = (meta.album || options?.folderName || 'MEMORIA ANDROID').toUpperCase();
                  const albumArtist = meta.albumArtist?.trim().toUpperCase() || undefined;

                  const cachedCover = !meta.coverUrl
                    ? getCachedCover(artist, title, album, albumArtist)
                    : undefined;
                  const coverUrl = meta.coverUrl ?? cachedCover;
                  const coverSource = meta.coverUrl ? 'local' : cachedCover ? 'online' : undefined;

                  let lyrics = meta.lyrics;
                  let syncedLyrics = meta.syncedLyrics;
                  let lyricsSource: 'offline' | undefined =
                    lyrics || syncedLyrics ? 'offline' : undefined;

                  if (matchingLrc) {
                    syncedLyrics = matchingLrc.raw;
                    lyrics = stripLrcTimestamps(matchingLrc.raw);
                    lyricsSource = 'offline';
                    saveCachedLyrics(artist, title, lyrics, syncedLyrics);
                  } else if (!lyrics && !syncedLyrics) {
                    const cachedLyrics = getCachedLyrics(artist, title);
                    if (cachedLyrics) {
                      lyrics = cachedLyrics.lyrics;
                      syncedLyrics = cachedLyrics.syncedLyrics;
                      lyricsSource = 'offline';
                    }
                  }

                  const baseTrackWithoutUrls: Omit<Track, 'objectUrl' | 'coverUrl'> = {
                    id: newId,
                    indexLabel: '00',
                    title,
                    artist,
                    album,
                    albumArtist,
                    trackNo: meta.trackNo,
                    duration: dur,
                    durationEstimated: hasDuration ? undefined : true,
                    format,
                    sampleRate: sampleRateLabel,
                    bitDepth: bitDepthLabel,
                    sourceSampleRate: nativeRate ?? undefined,
                    genre: meta.genre?.trim() || '',
                    notes: `Archivo local importado (${file.name}). Procesado en tiempo real a través de la cadena Biquad DSP y limitador suave.`,
                    coverSource,
                    lyrics,
                    syncedLyrics,
                    lyricsSource,
                    sourceType: 'file',
                    fileSignature: sig,
                    sourceFolderId: options?.sourceFolderId,
                    relativePath,
                    fileName: file.name,
                    lyricsSidecarPath: matchingLrc ? matchingLrcPath : undefined,
                    lyricsSidecarSignature: matchingLrc
                      ? computeFileSignature(matchingLrc.file)
                      : undefined,
                  };

                  const addedTrack: Track = {
                    ...baseTrackWithoutUrls,
                    indexLabel: '00',
                    coverUrl,
                    objectUrl,
                  };

                  addedCount += 1;
                  setTracks((prev) => {
                    const nextNum = String(prev.length + 1).padStart(2, '0');
                    return [...prev, { ...addedTrack, indexLabel: nextNum }];
                  });

                  // A file that can be read back from a linked folder is not
                  // copied into IndexedDB: a 2 GB library would blow the quota.
                  const canRelink = Boolean(options?.linkedHandle) && Boolean(relativePath);
                  void saveLocalTrack({
                    id: newId,
                    addedAt: Date.now() + offset,
                    audioBlob: canRelink ? undefined : file,
                    coverBlob: meta.coverBlob,
                    coverRemoteUrl: !meta.coverBlob ? cachedCover : undefined,
                    track: baseTrackWithoutUrls,
                  }).then((persisted) => {
                    // IndexedDB refused the write (quota, private mode…). Forget the
                    // signature so a later rescan can retry instead of silently
                    // treating the file as already imported forever.
                    if (!persisted) {
                      knownFileSignaturesRef.current.delete(sig);
                      setWriteFailureCount((prev) => prev + 1);
                    }
                    // Queue the lyrics only after the record exists: the lookup
                    // writes them straight into that record for offline use.
                    if (autoFetchMetadataRef.current && !lyrics && !syncedLyrics) {
                      enqueueLyricsPrefetch([addedTrack]);
                    }
                  });

                  if (activePlaylistId !== 'all') {
                    setPlaylists((prev) =>
                      prev.map((pl) =>
                        pl.id === activePlaylistId && !pl.trackIds.includes(newId)
                          ? { ...pl, trackIds: [...pl.trackIds, newId], updatedAt: Date.now() }
                          : pl
                      )
                    );
                  }

                  if (autoFetchMetadataRef.current && !coverUrl) {
                    void fetchCoverForTrack(addedTrack);
                  }

                  void measureAudioFileLoudness(file, nativeRate).then((analysis) => {
                    if (!analysis) return;
                    // Rate and depth were labelled from the header above; this only
                    // adds loudness so auto-gain can trim the track.
                    void updateLocalTrackMetadata(newId, {
                      loudnessLufs: analysis.loudnessLufs,
                      peakDb: analysis.peakDb,
                    });
                    setTracks((prev) =>
                      prev.map((trk) => {
                        if (trk.id !== newId) return trk;
                        const updated: Track = {
                          ...trk,
                          loudnessLufs: analysis.loudnessLufs,
                          peakDb: analysis.peakDb,
                        };
                        engineRef.current?.syncTrackLoudness(updated, false);
                        return updated;
                      })
                    );
                  });
                })
                .finally(finish);
            });
          });
        });

      importCancelledRef.current = false;
      setImportProgress({ completed: 0, total: importTasks.length, cancelled: false });
      try {
        await runWithConcurrency({
          items: importTasks,
          isCancelled: () => importCancelledRef.current,
          onProgress: (progress) => setImportProgress(progress),
          run: (task) => task(),
        });
      } finally {
        setImportProgress(null);
      }

      return { added: addedCount, matched: matchedExisting };
    },
    [
      activePlaylistId,
      currentTrackIdRef,
      engineRef,
      enqueueLyricsPrefetch,
      fetchCoverForTrack,
      sampleRate,
      setPlaylists,
    ]
  );

  /**
   * Applies the presence entries of a scan. The path and signature are always
   * refreshed; the metadata (duration, format, tags) is reread only when the
   * bytes changed and `rereadEdits` is on. That reread replaces the object URL
   * of the track, so it is the part a bulk change defers.
   */
  const applyPresenceRefresh = useCallback(
    async (entries: PresenceEntry[], rereadEdits: boolean): Promise<void> => {
      // Entries can outlive their track (removed while the bulk prompt was up):
      // applying them would create an object URL nobody ever revokes.
      const live = entries.filter((entry) =>
        tracksRef.current.some((trk) => trk.id === entry.trackId)
      );
      if (live.length === 0) return;

      const prepared = await Promise.all(
        live.map(async (entry) => {
          const previous = tracksRef.current.find((trk) => trk.id === entry.trackId);
          const reread = rereadEdits && entry.metadataChanged;
          // A signature-only upgrade reuses the URL that is already loaded;
          // a real edit needs a fresh snapshot of the file.
          const objectUrl =
            previous?.objectUrl && !reread ? previous.objectUrl : URL.createObjectURL(entry.file);
          const metadata = reread
            ? await readRefreshedTrackMetadata({
                file: entry.file,
                objectUrl,
                fallbackSampleRate: sampleRate,
              })
            : null;
          return { entry, objectUrl, metadata, previousUrl: previous?.objectUrl };
        })
      );

      for (const item of prepared) {
        if (item.previousUrl && item.previousUrl !== item.objectUrl) {
          URL.revokeObjectURL(item.previousUrl);
        }
        void updateLocalTrackMetadata(item.entry.trackId, {
          ...(item.metadata ?? {}),
          // The file was reread: it settles a genre the row still waits for.
          ...(item.metadata ? { genreRead: true } : {}),
          // A duration read from the file replaces the placeholder for good.
          ...(item.metadata?.duration !== undefined ? { durationEstimated: undefined } : {}),
          relativePath: item.entry.relativePath,
          fileSignature: item.entry.fileSignature,
          sourceMissing: false,
        });
      }

      const refreshedByTrackId = new Map(prepared.map((item) => [item.entry.trackId, item]));
      setTracks((prev) =>
        prev.map((trk) => {
          const item = refreshedByTrackId.get(trk.id);
          if (!item) return trk;
          return {
            ...trk,
            ...(item.metadata ?? {}),
            ...(item.metadata?.duration !== undefined ? { durationEstimated: undefined } : {}),
            objectUrl: item.objectUrl,
            relativePath: item.entry.relativePath,
            fileSignature: item.entry.fileSignature,
            sourceMissing: false,
          };
        })
      );
    },
    [sampleRate]
  );

  /**
   * Applies the `.lrc` sidecars of a scanned folder: a sidecar that appeared or
   * changed updates the track it belongs to, and one that disappeared clears
   * the lyrics it had supplied.
   */
  const applyLyricsSidecars = useCallback(
    async (
      folderId: string,
      scanned: { files: File[]; relativePaths: Map<File, string> }
    ): Promise<void> => {
      const sidecars: LyricsSidecarFile[] = scanned.files
        .filter(isLrcFile)
        .map((file) => ({
          file,
          relativePath: normalizeRelativePath(scanned.relativePaths.get(file) ?? file.name),
          fileSignature: computeFileSignature(file),
        }));

      // Both passes are scoped to the folder being scanned, so a sidecar here
      // cannot touch a track of another folder with a similar name.
      const tracks = tracksRef.current;
      const candidates = selectLyricsSidecarCandidates({ tracks, sidecars, folderId });
      const removals = selectLyricsSidecarRemovals({ tracks, sidecars, folderId });
      if (candidates.length === 0 && removals.length === 0) return;

      const patches = new Map<string, LyricsSidecarPatch>();
      await Promise.all(
        candidates.map(async (candidate) => {
          let rawText: string | null = null;
          if (candidate.mustReadText) {
            try {
              rawText = await readLyricsText(candidate.sidecar.file);
            } catch {
              // Unreadable sidecar: keep whatever the track already has.
              return;
            }
          }
          const track = tracksRef.current.find((trk) => trk.id === candidate.trackId);
          if (!track) return;
          const resolved = resolveLyricsSidecarUpdate({
            track,
            sidecar: candidate.sidecar,
            rawText,
          });
          patches.set(resolved.trackId, resolved.patch);
        })
      );

      if (patches.size === 0 && removals.length === 0) return;

      for (const [trackId, patch] of patches) {
        void updateLocalTrackMetadata(trackId, patch);
      }
      for (const trackId of removals) {
        void updateLocalTrackMetadata(trackId, {
          lyrics: undefined,
          syncedLyrics: undefined,
          lyricsSource: undefined,
          lyricsSidecarPath: undefined,
          lyricsSidecarSignature: undefined,
        });
      }

      const removedIds = new Set(removals);
      setTracks((prev) =>
        prev.map((trk) => {
          const patch = patches.get(trk.id);
          if (patch) return { ...trk, ...patch };
          if (!removedIds.has(trk.id)) return trk;
          return {
            ...trk,
            lyrics: undefined,
            syncedLyrics: undefined,
            lyricsSource: undefined,
            lyricsSidecarPath: undefined,
            lyricsSidecarSignature: undefined,
          };
        })
      );
    },
    []
  );

  /**
   * Reattaches tracks whose file disappeared to a folder that was just linked
   * under a new name or parent. Track ids are kept, so the playlists and the
   * recent history that point at them keep working.
   */
  const relocateMissingTracks = useCallback(
    async (folderId: string, scanned: ScannedFiles): Promise<number> => {
      const files: RelocationFile[] = scanned.files
        .filter(isAudioFile)
        .map((file) => ({
          file,
          relativePath: normalizeRelativePath(scanned.relativePaths.get(file) ?? file.name),
          fileSignature: computeFileSignature(file),
        }));

      const relocations = selectFolderRelocations({
        tracks: tracksRef.current,
        files,
        folderId,
      });
      if (relocations.length === 0) return 0;

      const objectUrls = new Map<string, string>();
      for (const relocation of relocations) {
        const previous = tracksRef.current.find((trk) => trk.id === relocation.trackId);
        objectUrls.set(
          relocation.trackId,
          previous?.objectUrl ?? URL.createObjectURL(relocation.file)
        );
        void updateLocalTrackMetadata(relocation.trackId, {
          sourceFolderId: relocation.folderId,
          relativePath: relocation.relativePath,
          fileSignature: relocation.fileSignature,
          sourceMissing: false,
        });
      }

      setTracks(
        applyRelocations(tracksRef.current, relocations).map((trk) => {
          const objectUrl = objectUrls.get(trk.id);
          return objectUrl && objectUrl !== trk.objectUrl ? { ...trk, objectUrl } : trk;
        })
      );
      return relocations.length;
    },
    []
  );

  const scanDirectoryHandle = useCallback(
    async (
      folder: LibraryFolderRecord,
      requestPermissionIfPrompt: boolean,
      options?: { relocateMissing?: boolean }
    ): Promise<boolean> => {
      if (!folder.handle) return false;
      const permitted = await ensureDirectoryReadPermission(
        folder.handle,
        requestPermissionIfPrompt
      );
      if (!permitted) return false;

      const scanned = await collectFilesFromDirectoryHandle(
        folder.handle,
        includeSubfoldersRef.current
      );
      // This scan knows which paths still exist: tracks pointing into the
      // folder whose file is gone become "missing", while returning or edited
      // files get their source reattached (and reread if the bytes changed).
      // It runs before the import on purpose: a file moved inside the folder is
      // the same audio under another path, and importing it first would leave
      // the old track missing plus a duplicate row.
      const presence = selectPresenceUpdates({
        tracks: tracksRef.current,
        folderId: folder.id,
        files: scanned.files
          .filter(isAudioFile)
          .map((file) => ({
            file,
            relativePath: scanned.relativePaths.get(file) ?? file.name,
            fileSignature: computeFileSignature(file),
          })),
      });

      // Files paired with a track under another path belong to it: the import
      // must not add them again.
      const movedFiles = new Set<File>();
      for (const entry of [...presence.relink, ...presence.edited]) {
        if (entry.pathChanged) movedFiles.add(entry.file);
      }

      const result = await handleFilesSelected(
        movedFiles.size > 0
          ? scanned.files.filter((file) => !movedFiles.has(file))
          : scanned.files,
        {
          sourceFolderId: folder.id,
          folderName: folder.name,
          relativePaths: scanned.relativePaths,
          linkedHandle: true,
        }
      );

      // Most passes touch a handful of files and can update them right away.
      // A pass that changes many at once (a folder copied over the library) is
      // held back: rereading all of it would stall the UI and cut playback.
      const plan = planPresenceRefresh(presence.edited);
      await applyPresenceRefresh([...presence.relink, ...plan.apply], true);
      if (plan.pending.length > 0) {
        setBulkRefreshEntries((prev) => {
          const merged = new Map(prev.map((entry) => [entry.trackId, entry]));
          plan.pending.forEach((entry) => merged.set(entry.trackId, entry));
          return [...merged.values()];
        });
      }

      if (presence.missingTrackIds.length > 0) {
        const missingIds = new Set(presence.missingTrackIds);
        for (const trackId of missingIds) {
          void updateLocalTrackMetadata(trackId, { sourceMissing: true });
        }
        setTracks((prev) =>
          prev.map((trk) =>
            missingIds.has(trk.id) && !trk.sourceMissing
              ? { ...trk, sourceMissing: true }
              : trk
          )
        );
      }

      // Sidecars are part of the folder, not only of the import: this pass
      // attaches new ones, refreshes edited ones and clears deleted ones.
      await applyLyricsSidecars(folder.id, scanned);

      if (options?.relocateMissing) {
        // A folder just linked under a new name or parent: the tracks whose file
        // vanished from the old record come back instead of staying missing.
        await relocateMissingTracks(folder.id, scanned);
      }

      const updated: LibraryFolderRecord = {
        ...folder,
        lastScannedAt: Date.now(),
        trackCount: result.added + result.matched,
      };
      await saveLibraryFolder(updated);
      setLibraryFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)));
      return true;
    },
    [applyLyricsSidecars, applyPresenceRefresh, handleFilesSelected, relocateMissingTracks]
  );
  scanDirectoryHandleRef.current = scanDirectoryHandle;

  /**
   * Phase 1 of a SAF scan: the row for one file, with its name as the only
   * metadata and not a byte read. No audioBlob either: the bytes stay where
   * they are and the row points at them.
   */
  const buildSafTrack = useCallback(
    (folder: LibraryFolderRecord, entry: SafFolderEntry, scanStartedAt: number): Track => {
      const parsed = parseFilenameArtistTitle(entry.name);
      return {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        indexLabel: '00',
        title: (parsed.title || entry.name).toUpperCase(),
        artist: (parsed.artist || 'ARCHIVO LOCAL').toUpperCase(),
        album: folder.name.toUpperCase(),
        duration: 0,
        durationEstimated: true,
        format: detectAudioFormat(entry.name),
        sampleRate: '—',
        bitDepth: '—',
        // Tags come in the second phase; an empty genre keeps the grid honest
        // until then. The old fixed genre filled it with a fake card.
        genre: '',
        notes: `Archivo local importado (${entry.name}).`,
        sourceType: 'file',
        fileSignature: safEntrySignature(entry),
        sourceFolderId: folder.id,
        relativePath: normalizeRelativePath(entry.relativePath),
        fileName: entry.name,
        nativeDocumentId: entry.documentId,
        tagStatus: 0,
        lastSeenAt: scanStartedAt,
      };
    },
    []
  );

  /**
   * Phase 2 of a SAF scan, one file: reads its tags from the head of the
   * document and leaves the audio where it is. It writes nothing itself: the
   * caller batches the patches, so a pass over thousands of files is not a
   * transaction and a render per file.
   *
   * The head is bounded (SAF_HEAD_BYTES). Copying whole files through the bridge
   * for their tags filled the WebView's blob_storage with a mirror of the
   * library, and the system killed the renderer in the middle of a scan.
   */
  const readSafTrackTags = useCallback(
    async (
      folder: LibraryFolderRecord,
      track: Track,
      coverBudgetBytes: number
    ): Promise<SafTrackPromotion | null> => {
      if (!folder.nativeTreeUri || !track.nativeDocumentId || !track.fileName) return null;
      try {
        const head = await readSafFileHead(folder.nativeTreeUri, {
          documentId: track.nativeDocumentId,
          name: track.fileName,
        });
        // Bytes straight into the parsers: a File here would be stored in
        // blob_storage, one per track, and that is what killed the renderer.
        const meta = parseId3Metadata(head.bytes, { maxCoverBytes: coverBudgetBytes });
        // FLAC carries no ID3 frames: its genre and album artist are Vorbis
        // comments.
        const flacGenre = meta.genre ? undefined : parseFlacGenre(head.bytes).genre;
        const flacAlbumArtist = meta.albumArtist
          ? undefined
          : parseFlacAlbumArtist(head.bytes).albumArtist;
        const formatInfo = parseAudioFormatHeader(head.bytes);
        // The header decides the container and its depth; the platform reader
        // covers what a header may not carry (a FLAC without ID3, an Ogg).
        const nativeRate = formatInfo?.sampleRate ?? head.sampleRate ?? null;
        const nativeFormat: AudioFormatInfo | null =
          formatInfo ??
          (nativeRate !== null || head.bitsPerSample !== null
            ? {
                format: detectAudioFormat(track.fileName),
                sampleRate: nativeRate ?? 0,
                bitDepth: head.bitsPerSample,
              }
            : null);
        const duration = head.duration ?? 0;
        // Only what the head already carried: reading the picture of every file
        // here would put a native read in front of each of fourteen thousand
        // tracks. The art of a track is read when its row is actually shown.
        const coverBlob = meta.coverBlob ?? undefined;
        const patch: LocalTrackPatch = {
          title: (meta.title || head.tags.title || track.title).toUpperCase(),
          artist: (meta.artist || head.tags.artist || track.artist).toUpperCase(),
          album: (meta.album || head.tags.album || track.album).toUpperCase(),
          trackNo: meta.trackNo ?? track.trackNo,
          albumArtist:
            meta.albumArtist?.trim().toUpperCase() ||
            flacAlbumArtist?.toUpperCase() ||
            track.albumArtist,
          genre: meta.genre?.trim() || flacGenre || (track.genre === LEGACY_LOCAL_GENRE ? '' : track.genre),
          duration: duration > 0 ? duration : track.duration || 180,
          durationEstimated: duration > 0 ? undefined : true,
          format: nativeFormat?.format ?? track.format,
          sampleRate: formatSampleRateLabel(nativeRate) ?? track.sampleRate,
          bitDepth: formatBitDepthLabel(nativeFormat) ?? track.bitDepth,
          sourceSampleRate: nativeRate ?? undefined,
          coverSource: coverBlob ? 'local' : undefined,
          lyrics: meta.lyrics ?? track.lyrics,
          syncedLyrics: meta.syncedLyrics ?? track.syncedLyrics,
          lyricsSource: meta.lyrics || meta.syncedLyrics ? 'offline' : track.lyricsSource,
          // The head was parsed: a genre it does not carry is the answer.
          tagStatus: 1,
          genreRead: true,
          sourceMissing: false,
        };
        // A URL is only kept while this pass still has room for one: the track
        // would hold it for the whole session. The bytes are stored either way.
        const coverUrl =
          meta.coverUrl ??
          (coverBlob && coverBudgetBytes > 0 ? URL.createObjectURL(coverBlob) : undefined);
        return {
          id: track.id,
          patch,
          coverUrl,
          coverBlob,
          coverBytes: coverBlob?.size,
        };
      } catch {
        // Unreadable file: it stays at tag_status 0 and the next scan retries.
        return null;
      }
    },
    []
  );
  // The startup pass runs from an effect declared above, so it reaches the
  // reader through this ref instead of a dependency that would re-run it.
  readSafTrackTagsRef.current = readSafTrackTags;

  /**
   * Detail view of one SAF track, read on demand: after a restart the library
   * holds references, not audio, so the bytes are fetched when they are needed.
   */
  const ensureLocalTrackSource = useCallback(async (track: Track): Promise<string | null> => {
    if (track.objectUrl) return track.objectUrl;
    if (!track.sourceFolderId || !track.nativeDocumentId || !track.fileName) return null;
    const folder = libraryFoldersRef.current.find((f) => f.id === track.sourceFolderId);
    if (!folder?.nativeTreeUri) return null;
    try {
      const file = await readSafFile(folder.nativeTreeUri, {
        documentId: track.nativeDocumentId,
        name: track.fileName,
      });
      const objectUrl = URL.createObjectURL(file);
      setTracks((prev) => prev.map((trk) => (trk.id === track.id ? { ...trk, objectUrl } : trk)));
      return objectUrl;
    } catch {
      return null;
    }
  }, []);

  /**
   * SAF scan, in the two phases Poweramp's binary showed: a listing pass that
   * registers files and stamps what it saw, and a tag pass that only touches the
   * pending rows. Deletion happens by that stamp, guarded against a listing that
   * did not finish or came back empty.
   */
  const scanSafFolder = useCallback(
    async (folder: LibraryFolderRecord): Promise<boolean> => {
      if (!folder.nativeTreeUri) return false;
      const uri = folder.nativeTreeUri;
      const scanStartedAt = Date.now();
      setLibraryScanActive(true);
      setIsScanningLibrary(true);
      setSafScanProgress({
        folderId: folder.id,
        folderName: folder.name,
        phase: 'listing',
        done: 0,
        total: 0,
      });

      try {
        const known = tracksRef.current.filter((trk) => trk.sourceFolderId === folder.id);
        const knownBySignature = new Map<string, Track>();
        for (const trk of known) {
          if (trk.fileSignature) knownBySignature.set(trk.fileSignature, trk);
        }

        const seen: { id: string; signature: string }[] = [];
        const created: Track[] = [];
        const lrcEntries: SafFolderEntry[] = [];
        let listed = 0;

        // Rows go to IndexedDB and to React in batches: one transaction and one
        // render per file is what kept a big folder from showing anything.
        let batch: Track[] = [];
        const flush = async (): Promise<void> => {
          if (batch.length === 0) return;
          const pending = batch;
          batch = [];
          const records = pending.map((track) => ({
            id: track.id,
            addedAt: track.lastSeenAt ?? scanStartedAt,
            track,
          }));
          if (!(await saveLocalTracksBatch(records))) return;
          for (const track of pending) {
            if (track.fileSignature) knownFileSignaturesRef.current.add(track.fileSignature);
          }
          created.push(...pending);
          setTracks((prev) => {
            const start = prev.length;
            return [
              ...prev,
              ...pending.map((track, offset) => ({
                ...track,
                indexLabel: String(start + offset + 1).padStart(2, '0'),
              })),
            ];
          });
        };

        const walk = await walkSafFolder(uri, {
          onPage: async ([entry]) => {
            if (!isSafLibraryEntry(entry)) return;
            if (isSafLyricsEntry(entry)) {
              lrcEntries.push(entry);
              return;
            }
            listed += 1;
            const signature = safEntrySignature(entry);
            const match = knownBySignature.get(signature);
            if (match) {
              knownBySignature.delete(signature);
              seen.push({ id: match.id, signature });
            } else {
              const track = buildSafTrack(folder, entry, scanStartedAt);
              batch.push(track);
              seen.push({ id: track.id, signature });
              if (batch.length >= SAF_REGISTER_BATCH) await flush();
            }
            if (listed % 20 === 0) {
              setSafScanProgress((prev) =>
                prev && prev.phase === 'listing' ? { ...prev, done: listed } : prev
              );
            }
          },
        });

        await flush();
        await markLocalTracksSeen(seen, scanStartedAt);

        let removedCount = 0;
        if (
          shouldPruneMissingTracks({
            complete: walk.complete,
            listedFiles: listed,
            knownTracks: known.length,
          })
        ) {
          const removed = await deleteUnseenLocalTracks(folder.id, scanStartedAt);
          removedCount = removed.length;
          if (removedCount > 0) removeTracksByIds(new Set(removed));
        }

        // Sidecars are tiny and every track they may attach to already exists.
        if (lrcEntries.length > 0) {
          const lrcFiles: File[] = [];
          const lrcPaths = new Map<File, string>();
          for (const entry of lrcEntries) {
            try {
              const file = await readSafFile(uri, {
                documentId: entry.documentId,
                name: entry.name,
              });
              lrcFiles.push(file);
              lrcPaths.set(file, normalizeRelativePath(entry.relativePath));
            } catch {
              // An unreadable sidecar must not stop the scan.
            }
          }
          await applyLyricsSidecars(folder.id, { files: lrcFiles, relativePaths: lrcPaths });
        }

        const pending = [
          ...known.filter((trk) => trk.tagStatus !== 1 || trk.genre === LEGACY_LOCAL_GENRE),
          ...created,
        ];
        if (pending.length > 0) {
          setSafScanProgress({
            folderId: folder.id,
            folderName: folder.name,
            phase: 'tags',
            done: 0,
            total: pending.length,
          });
          let batch: SafTrackPromotion[] = [];
          // Covers wait for the reads to end. A cover write that lands while
          // the next file is being read keeps the disk busy enough to hold the
          // page for most of a second, so the pictures are saved in one go
          // after the last read, in small groups.
          const covers: Array<{ id: string; blob?: Blob; url?: string }> = [];
          const flush = async (): Promise<void> => {
            if (batch.length === 0) return;
            const done = batch;
            batch = [];
            await updateLocalTrackMetadataBatch(
              done.map((promotion) => ({ id: promotion.id, patch: promotion.patch }))
            );
            for (const promotion of done) {
              // The bytes are what the library keeps: a blob: URL would be
              // refused by the downloader, which only takes a remote address.
              if (promotion.coverBlob) covers.push({ id: promotion.id, blob: promotion.coverBlob });
              else if (promotion.coverUrl) covers.push({ id: promotion.id, url: promotion.coverUrl });
            }
            const byId = new Map(done.map((promotion) => [promotion.id, promotion]));
            setTracks((prev) =>
              prev.map((trk) => {
                const promotion = byId.get(trk.id);
                if (!promotion) return trk;
                return {
                  ...trk,
                  ...withoutReadFlag(promotion.patch),
                  coverUrl: promotion.coverUrl ?? trk.coverUrl,
                };
              })
            );
          };
          // Art is taken only while this lasts: the URL a cover creates is held
          // by its track for the whole session.
          let coverBudgetBytes = SAF_COVER_BUDGET_BYTES;
          await runWithConcurrency({
            items: pending,
            concurrency: Math.min(pending.length, SAF_TAG_CONCURRENCY),
            run: async (trk) => {
              await yieldToBackground();
              beginFileRead();
              let promotion: SafTrackPromotion | null;
              try {
                promotion = await readSafTrackTags(folder, trk, coverBudgetBytes);
              } finally {
                endFileRead();
              }
              if (!promotion) return;
              // The picture is already stored under the same key: writing it
              // again only opens a transaction the next read has to wait for.
              if (promotion.coverBlob) {
                const key = await coverKeyFor(promotion.coverBlob);
                if (key === trk.localCoverKey) delete promotion.coverBlob;
              }
              if (promotion.coverUrl) coverBudgetBytes -= promotion.coverBytes ?? 0;
              batch.push(promotion);
              if (batch.length >= SAF_PROMOTE_BATCH) await flush();
            },
            onProgress: (progress) =>
              setSafScanProgress({
                folderId: folder.id,
                folderName: folder.name,
                phase: 'tags',
                done: progress.completed,
                total: progress.total,
              }),
          });
          await flush();
          // Reads and metadata batches are done; the pictures can land now.
          setLibraryScanActive(false);
          // Let the reads finish and the disk settle before the first write.
          await new Promise((resolve) => window.setTimeout(resolve, 1500));

          for (let index = 0; index < covers.length; index += COVER_REPAIR_BATCH) {
            // Another row may be reading its picture right now; wait for it.
            while (fileReadsInFlight()) {
              await new Promise((resolve) => window.setTimeout(resolve, 200));
            }
            const group = covers.slice(index, index + COVER_REPAIR_BATCH);
            for (const cover of group) {
              await new Promise((resolve) => window.setTimeout(resolve, 500));
              if (cover.blob) await saveLocalTrackCover(cover.id, cover.blob);
              else if (cover.url) await persistCoverBlob(cover.id, cover.url);
            }
            await new Promise((resolve) =>
              window.setTimeout(resolve, COVER_REPAIR_PAUSE_MS)
            );
          }
        }

        const updated: LibraryFolderRecord = {
          ...folder,
          trackCount: Math.max(0, known.length + created.length - removedCount),
          lastScannedAt: Date.now(),
        };
        await saveLibraryFolder(updated);
        setLibraryFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)));
        return true;
      } finally {
        setLibraryScanActive(false);
        setSafScanProgress(null);
        setIsScanningLibrary(false);
        // The pass copied every file it read; keep the newest of those and drop
        // the rest, so the cache stays a window instead of a mirror.
        void pruneSafFileCache();
      }
    },
    [applyLyricsSidecars, buildSafTrack, readSafTrackTags]
  );

  /**
   * Disc numbers for a folder whose rows were scanned before `TRCK` was kept:
   * the scan only reads pending rows (`tagStatus !== 1`), so without this those
   * rows keep numbering by position forever.
   *
   * The read is the scan's (one bounded SAF head per file, never a copy of the
   * audio) and the write is batched the same way, but it only patches
   * `trackNo`: art, lyrics, play counts and the file signature stay untouched,
   * and a row that already carries a number is skipped, so a second run is
   * free. Nothing in the UI calls it yet: on a six-figure library it is a long
   * pass and it wants a button and a progress line before it is offered.
   */
  const backfillAlbumTrackNumbers = useCallback(
    async (
      folderId: string,
      onProgress?: (done: number, total: number) => void
    ): Promise<TrackNumberBackfillOutcome | null> => {
      const folder = libraryFoldersRef.current.find((entry) => entry.id === folderId);
      if (!folder?.nativeTreeUri) return null;
      const uri = folder.nativeTreeUri;
      const rows = tracksRef.current.filter(
        (trk) =>
          trk.sourceFolderId === folder.id && Boolean(trk.nativeDocumentId) && Boolean(trk.fileName)
      );
      if (rows.length === 0) return null;

      return runTrackNumberBackfill({
        tracks: rows,
        onProgress,
        readTrackNo: async (trk) => {
          const ref = {
            documentId: trk.nativeDocumentId as string,
            name: trk.fileName as string,
          };
          // One text frame, not a Blob per file: the browser keeps every blob it
          // is handed, and this pass runs over the whole library.
          const head = await readSafFileHead(uri, ref, SAF_TAG_HEAD_BYTES);
          const trackNo = parseId3Metadata(head.bytes, { maxCoverBytes: 0 }).trackNo;
          if (trackNo !== undefined) return { kind: 'number', value: trackNo };

          // FLAC has no ID3: its number lives in the VORBIS_COMMENT block that
          // follows the "fLaC" magic, inside the same head.
          const flac = parseFlacTrackNo(head.bytes);
          if (flac.trackNo !== undefined) return { kind: 'number', value: flac.trackNo };

          // No number in the small head. Two cases look the same and are not: a
          // tag that ends inside it has none at all, while one cut by it (art
          // stored before TRCK, or a metadata block past the head) is reread
          // whole before that is said.
          const span = id3TagSpan(head.bytes);
          const cutTag = span !== null && span > head.bytes.length;
          const wholeFile = head.size <= head.bytes.length;
          if (wholeFile || (!cutTag && !flac.cut)) return { kind: 'none' };

          const full = await readSafFileHead(uri, ref, SAF_HEAD_BYTES);
          const fullTrackNo =
            parseId3Metadata(full.bytes, { maxCoverBytes: 0 }).trackNo ??
            parseFlacTrackNo(full.bytes).trackNo;
          return fullTrackNo === undefined
            ? { kind: 'none' }
            : { kind: 'number', value: fullTrackNo };
        },
        writeBatch: async (updates) => {
          if (!(await updateLocalTrackMetadataBatch(updates))) return false;
          const written = new Map(updates.map((update) => [update.id, update.patch.trackNo]));
          setTracks((prev) =>
            prev.map((trk) => (written.has(trk.id) ? { ...trk, trackNo: written.get(trk.id) } : trk))
          );
          return true;
        },
      });
    },
    []
  );

  /**
   * The same pass, for every linked folder, behind the counter the scan's
   * button shows. The whole library is counted first, so the line reports one
   * total instead of starting over at each folder.
   */
  const handleBackfillTrackNumbers = useCallback(async (): Promise<TrackNumberBackfillResult | null> => {
    const folders = libraryFoldersRef.current.filter((folder) => folder.nativeTreeUri);
    const rowsPerFolder = new Map<string, number>();
    for (const folder of folders) {
      rowsPerFolder.set(
        folder.id,
        tracksRef.current.filter(
          (trk) =>
            trk.sourceFolderId === folder.id &&
            !trk.trackNo &&
            Boolean(trk.nativeDocumentId) &&
            Boolean(trk.fileName)
        ).length
      );
    }
    const total = [...rowsPerFolder.values()].reduce((sum, count) => sum + count, 0);
    const summary: TrackNumberBackfillResult = {
      scanned: 0,
      updated: 0,
      none: 0,
      unreadable: 0,
      failedWrites: 0,
    };
    if (total === 0) {
      setTrackNumberBackfillSummary(summary);
      return summary;
    }

    setIsBackfillingTrackNumbers(true);
    setTrackNumberBackfillProgress({ done: 0, total });
    setTrackNumberBackfillSummary(null);
    let base = 0;
    try {
      for (const folder of folders) {
        const pending = rowsPerFolder.get(folder.id) ?? 0;
        if (pending === 0) continue;
        const outcome = await backfillAlbumTrackNumbers(folder.id, (done) =>
          setTrackNumberBackfillProgress({ done: Math.min(base + done, total), total })
        );
        if (outcome) {
          summary.scanned += outcome.result.scanned;
          summary.updated += outcome.result.updated;
          summary.none += outcome.result.none;
          summary.unreadable += outcome.result.unreadable;
          summary.failedWrites += outcome.result.failedWrites;
        }
        base += pending;
      }
    } finally {
      // The summary replaces the counter in the same batch: it is set first so
      // there is never a frame with neither, even if the two are flushed apart.
      setTrackNumberBackfillSummary(summary);
      setTrackNumberBackfillProgress(null);
      setIsBackfillingTrackNumbers(false);
    }
    return summary;
  }, [backfillAlbumTrackNumbers]);

  const handleAcceptBulkRefresh = useCallback(async () => {
    const entries = bulkRefreshEntriesRef.current;
    if (entries.length === 0) return;
    setBulkRefreshEntries([]);
    setIsScanningLibrary(true);
    try {
      await applyPresenceRefresh(entries, true);
    } finally {
      setIsScanningLibrary(false);
    }
  }, [applyPresenceRefresh]);

  const handleDismissBulkRefresh = useCallback(() => {
    const entries = bulkRefreshEntriesRef.current;
    if (entries.length === 0) return;
    setBulkRefreshEntries([]);
    // The files did change on disk; only the reread is skipped. Storing the new
    // signature keeps the same files from being offered again on every scan.
    void applyPresenceRefresh(entries, false);
  }, [applyPresenceRefresh]);

  const handleAddLibraryFolder = useCallback(async () => {
    if (safFolderAvailable()) {
      pendingLinkFolderIdRef.current = null;
      // The picker answers with the grant itself, so the folder is saved and
      // listed afterwards instead of holding the window on the UI thread.
      const picked = await pickSafFolder();
      if (!picked) return;
      const folderName = picked.name || 'Carpeta local';

      const existing = libraryFoldersRef.current.find(
        (f) => f.nativeTreeUri === picked.uri
      );
      const record: LibraryFolderRecord = existing
        ? { ...existing, nativeTreeUri: picked.uri, name: existing.name || folderName }
        : {
            id: `saf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: folderName,
            pathLabel: folderName,
            kind: 'path',
            nativeTreeUri: picked.uri,
            addedAt: Date.now(),
            lastScannedAt: null,
            trackCount: 0,
          };

      await saveLibraryFolder(record);
      setLibraryFolders((prev) => {
        const exists = prev.some((f) => f.id === record.id);
        return exists
          ? prev.map((f) => (f.id === record.id ? record : f))
          : [...prev, record];
      });
      await scanSafFolder(record);
      return;
    }

    if (!DIRECTORY_PICKER_USABLE) {
      pendingLinkFolderIdRef.current = null;
      folderInputRef.current?.click();
      return;
    }

    const picked = await pickDirectoryHandle();
    if (picked.status === 'cancelled') return;

    if (picked.status === 'unsupported') {
      pendingLinkFolderIdRef.current = null;
      folderInputRef.current?.click();
      return;
    }

    const handle = picked.handle;
    const existing = libraryFoldersRef.current.find(
      (f) => f.kind === 'handle' && f.name === handle.name
    );

    const record: LibraryFolderRecord = existing
      ? { ...existing, handle }
      : {
          id: `dir-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: handle.name,
          pathLabel: handle.name,
          kind: 'handle',
          addedAt: Date.now(),
          lastScannedAt: null,
          trackCount: 0,
          handle,
        };

    await saveLibraryFolder(record);
    setLibraryFolders((prev) => {
      const exists = prev.some((f) => f.id === record.id);
      return exists ? prev.map((f) => (f.id === record.id ? record : f)) : [...prev, record];
    });

    setIsScanningLibrary(true);
    try {
      // A brand new record may be a folder that moved: give the tracks that
      // were waiting for it the chance to come back.
      await scanDirectoryHandle(record, true, { relocateMissing: !existing });
    } finally {
      setIsScanningLibrary(false);
    }
  }, [folderInputRef, scanDirectoryHandle, scanSafFolder]);

  const handleFolderInputSelected = useCallback(
    async (fileList: FileList) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const extractedName = extractRootFolderName(files, t.settings.sourceKindDirectory);
      const pendingId = pendingLinkFolderIdRef.current;
      pendingLinkFolderIdRef.current = null;

      const existing = pendingId
        ? libraryFoldersRef.current.find((f) => f.id === pendingId)
        : libraryFoldersRef.current.find(
            (f) => f.kind === 'directory' && f.name === extractedName
          );

      const folderId =
        existing?.id ?? `dir-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const folderName = existing?.name || extractedName;

      const initialRecord: LibraryFolderRecord = existing
        ? { ...existing, kind: existing.kind === 'path' ? 'path' : 'directory' }
        : {
            id: folderId,
            name: folderName,
            pathLabel: folderName,
            kind: 'directory',
            addedAt: Date.now(),
            lastScannedAt: null,
            trackCount: 0,
          };

      setIsScanningLibrary(true);
      try {
        const result = await handleFilesSelected(files, {
          sourceFolderId: folderId,
          folderName,
        });

        if (!existing) {
          // The directory-input fallback has no handles, so the relative paths
          // are rebuilt from `webkitRelativePath` to relocate a moved folder.
          const relativePaths = new Map<File, string>();
          files.filter(isAudioFile).forEach((file) => {
            const webkitPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
            relativePaths.set(
              file,
              webkitPath ? webkitPath.split('/').slice(1).join('/') : file.name
            );
          });
          await relocateMissingTracks(folderId, { files, relativePaths });
        }

        const finalRecord: LibraryFolderRecord = {
          ...initialRecord,
          lastScannedAt: Date.now(),
          trackCount: result.added + result.matched,
        };
        await saveLibraryFolder(finalRecord);
        setLibraryFolders((prev) => {
          const exists = prev.some((f) => f.id === finalRecord.id);
          return exists
            ? prev.map((f) => (f.id === finalRecord.id ? finalRecord : f))
            : [...prev, finalRecord];
        });
      } finally {
        setIsScanningLibrary(false);
      }
    },
    [handleFilesSelected, relocateMissingTracks, t.settings.sourceKindDirectory]
  );

  const handleRescanFolder = useCallback(
    async (folderId: string) => {
      const folder = libraryFoldersRef.current.find((f) => f.id === folderId);
      if (!folder) return;

      if (folder.nativeTreeUri) {
        // The grant was taken with the pick; a revoked one comes back as a
        // PERMISSION_LOST rejection the settings panel surfaces.
        await scanSafFolder(folder);
        return;
      }

      if (folder.kind === 'handle' && folder.handle) {
        setIsScanningLibrary(true);
        try {
          await scanDirectoryHandle(folder, true);
        } finally {
          setIsScanningLibrary(false);
        }
        return;
      }

      pendingLinkFolderIdRef.current = folder.id;
      if (!DIRECTORY_PICKER_USABLE) {
        folderInputRef.current?.click();
        return;
      }
      const picked = await pickDirectoryHandle();
      if (picked.status === 'cancelled') {
        pendingLinkFolderIdRef.current = null;
        return;
      }
      if (picked.status === 'unsupported') {
        folderInputRef.current?.click();
        return;
      }

      pendingLinkFolderIdRef.current = null;
      const updatedRecord: LibraryFolderRecord = {
        ...folder,
        kind: 'handle',
        handle: picked.handle,
        name: folder.name || picked.handle.name,
      };
      await saveLibraryFolder(updatedRecord);
      setLibraryFolders((prev) => prev.map((f) => (f.id === folder.id ? updatedRecord : f)));
      setIsScanningLibrary(true);
      try {
        await scanDirectoryHandle(updatedRecord, true);
      } finally {
        setIsScanningLibrary(false);
      }
    },
    [folderInputRef, scanDirectoryHandle, scanSafFolder]
  );

  const handleScanAllFolders = useCallback(async () => {
    const folders = libraryFoldersRef.current;
    if (folders.length === 0) return;

    const nativeFolders = folders.filter((f) => Boolean(f.nativeTreeUri));
    const scanNativeFolders = async () => {
      for (const folder of nativeFolders) {
        try {
          await scanSafFolder(folder);
        } catch {
          // A revoked grant must not stop the folders after it.
        }
      }
    };

    const handleFolders = folders.filter((f) => f.kind === 'handle' && f.handle);
    if (handleFolders.length === 0) {
      if (nativeFolders.length > 0) {
        setIsScanningLibrary(true);
        try {
          await scanNativeFolders();
        } finally {
          lastAutoScanAtRef.current = Date.now();
          setIsScanningLibrary(false);
        }
        return;
      }
      await handleRescanFolder(folders[0].id);
      return;
    }

    setIsScanningLibrary(true);
    try {
      const summary = await scanFoldersSequentially({
        folders: handleFolders,
        requestPermissionIfPrompt: true,
        scan: scanDirectoryHandle,
      });
      setLibraryPermissionPending(summary.blocked > 0);
      await scanNativeFolders();
    } finally {
      lastAutoScanAtRef.current = Date.now();
      setIsScanningLibrary(false);
    }
  }, [handleRescanFolder, scanDirectoryHandle, scanSafFolder]);

  // New music usually appears while the app sits in a tab: rescan whenever the
  // window regains focus or the tab becomes visible again. The pass never
  // prompts (a request outside a user gesture is rejected anyway) and it is
  // throttled so alt-tabbing does not rescan the whole folder tree each time.
  useEffect(() => {
    const rescanOnReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }

      const handleFolders = libraryFoldersRef.current.filter(
        (f) => f.kind === 'handle' && f.handle
      );
      const now = Date.now();
      if (
        !shouldRescanOnFocus({
          autoScan: autoScanFoldersRef.current,
          folderCount: handleFolders.length,
          isScanning: isScanningLibraryRef.current,
          lastRunAt: lastAutoScanAtRef.current,
          now,
        })
      ) {
        return;
      }

      lastAutoScanAtRef.current = now;
      setIsScanningLibrary(true);
      void (async () => {
        try {
          const summary = await scanFoldersSequentially({
            folders: handleFolders,
            requestPermissionIfPrompt: false,
            scan: scanDirectoryHandle,
          });
          setLibraryPermissionPending(summary.blocked > 0);
        } finally {
          setIsScanningLibrary(false);
        }
      })();
    };

    window.addEventListener('focus', rescanOnReturn);
    document.addEventListener('visibilitychange', rescanOnReturn);
    return () => {
      window.removeEventListener('focus', rescanOnReturn);
      document.removeEventListener('visibilitychange', rescanOnReturn);
    };
  }, [scanDirectoryHandle]);

  // Playback asks for this when a track has lost its source file after a reload.
  useEffect(() => {
    relinkSourcesRef.current = () => {
      void handleScanAllFolders();
    };
    return () => {
      relinkSourcesRef.current = null;
    };
  }, [handleScanAllFolders, relinkSourcesRef]);

  /** Drops a track's record and the blob URLs that only it was using. */
  const forgetTrackResources = (track: Track) => {
    void deleteLocalTrack(track.id);
    if (track.fileSignature) {
      knownFileSignaturesRef.current.delete(track.fileSignature);
    }
    if (track.objectUrl) {
      URL.revokeObjectURL(track.objectUrl);
    }
    if (track.coverUrl && track.coverUrl.startsWith('blob:')) {
      URL.revokeObjectURL(track.coverUrl);
    }
  };

  /**
   * Drops tracks and keeps everything that points at them in sync: records,
   * blob URLs, playlists, recent sessions and the player. The next state is
   * computed before updating, because starting playback inside a state updater
   * is a side effect React may run twice.
   */
  const removeTracksByIds = (removedIds: ReadonlySet<string>) => {
    if (removedIds.size === 0) return;

    for (const track of tracksRef.current) {
      if (removedIds.has(track.id)) forgetTrackResources(track);
    }

    const remaining = tracksRef.current.filter((track) => !removedIds.has(track.id));
    setTracks(remaining);
    // Only the playing track needs a replacement; the player ignores any other
    // id, and calling it once keeps a single handoff for the whole batch.
    const currentId = currentTrackIdRef.current;
    if (removedIds.has(currentId)) {
      onTrackRemovedRef.current(currentId, remaining);
    }

    setPlaylists((prev) => prunePlaylists(prev, removedIds, Date.now()));
    setRecentHistory((prev) => pruneRecentHistory(prev, removedIds));
  };

  const handleRemoveTrack = (id: string) => {
    removeTracksByIds(new Set([id]));
  };

  /**
   * Unlinks a folder and, when asked, takes its tracks with it: without the
   * folder they can never be rescanned, so keeping them would leave rows that
   * nothing can reach again.
   */
  const handleRemoveLibraryFolder = async (
    folderId: string,
    options?: { removeTracks?: boolean }
  ) => {
    const removedRecord = libraryFoldersRef.current.find((f) => f.id === folderId);
    await deleteLibraryFolder(folderId);
    setLibraryFolders((prev) => prev.filter((f) => f.id !== folderId));
    // Android keeps a tree grant after the record is gone: giving it back here
    // is the difference between "forgot the folder" and "can still read it".
    if (removedRecord?.nativeTreeUri) void releaseSafFolder(removedRecord.nativeTreeUri);
    if (options?.removeTracks) {
      removeTracksByIds(new Set(selectFolderTrackIds(tracksRef.current, folderId)));
    }
  };

  /** Stops the import loop; the files already probed keep their tracks. */
  const handleCancelImport = useCallback(() => {
    importCancelledRef.current = true;
  }, []);

  /**
   * Removes every track flagged missing by the last scan, together with its
   * playlist memberships and recent sessions, in a single update.
   */
  /**
   * A track really started playing. The count is written once per start, not
   * per render and not on a resume, so "most played" means what it says.
   */
  const handleTrackStarted = useCallback((trackId: string) => {
    const track = tracksRef.current.find((entry) => entry.id === trackId);
    if (!track) return;

    const playCount = (track.playCount ?? 0) + 1;
    const lastPlayedAt = Date.now();
    setTracks((prev) =>
      prev.map((entry) =>
        entry.id === trackId ? { ...entry, playCount, lastPlayedAt } : entry
      )
    );
    // The synth is code and never reaches the library store.
    if (track.sourceType === 'file') {
      void updateLocalTrackMetadata(trackId, { playCount, lastPlayedAt });
    }
  }, []);

  const handleRemoveMissingTracks = () => {
    removeTracksByIds(new Set(selectMissingTrackIds(tracksRef.current)));
  };

  /**
   * Applies the track half of a restored backup. Statistics and loudness merge
   * into the rows that already exist; a folder track the library lost comes
   * back as missing so the next rescan relinks its audio instead of the row
   * pretending to be playable with no file behind it.
   */
  const handleRestoreLibraryBackup = async (plan: LibraryRestorePlan) => {
    const patches = new Map(plan.trackUpdates.map((entry) => [entry.id, entry.patch]));
    for (const entry of plan.trackUpdates) {
      await updateLocalTrackMetadata(entry.id, entry.patch);
    }

    const restored: Track[] = plan.tracksToAdd.map((entry) => ({
      ...entry,
      sourceType: 'file' as const,
      sourceMissing: true,
    }));
    for (const entry of restored) {
      await saveLocalTrack({ id: entry.id, addedAt: Date.now(), track: entry });
    }

    setTracks((prev) => {
      const merged = prev.map((entry) => {
        const patch = patches.get(entry.id);
        return patch ? { ...entry, ...patch } : entry;
      });
      const known = new Set(merged.map((entry) => entry.id));
      return [...merged, ...restored.filter((entry) => !known.has(entry.id))];
    });
    void refreshLibraryHealth();
  };

  return {
    tracks,
    pendingSourceCount,
    missingTrackCount: missingTrackIds.length,
    libraryHealth,
    refreshLibraryHealth,
    importProgress,
    safScanProgress,
    ensureLocalTrackSource,
    handleCancelImport,
    libraryFolders,
    isScanningLibrary,
    libraryPermissionPending,
    bulkRefreshPendingCount: bulkRefreshEntries.length,
    handleAcceptBulkRefresh,
    handleDismissBulkRefresh,
    includeSubfolders,
    autoScanFolders,
    autoFetchMetadata,
    handleToggleIncludeSubfolders,
    handleToggleAutoScanFolders,
    handleToggleAutoFetchMetadata,
    handleFilesSelected,
    handleAddLibraryFolder,
    handleFolderInputSelected,
    handleRescanFolder,
    handleScanAllFolders,
    backfillAlbumTrackNumbers,
    handleBackfillTrackNumbers,
    trackNumberBackfillProgress,
    trackNumberBackfillSummary,
    isBackfillingTrackNumbers,
    handleRemoveLibraryFolder,
    handleRemoveTrack,
    handleTrackStarted,
    handleRemoveMissingTracks,
    handleRestoreLibraryBackup,
    downloadingCoverIds,
    isBatchDownloadingCovers,
    coverErrors,
    handleDownloadTrackCover,
    handleReplaceTrackCover,
    handleDownloadAllMissingCovers,
    handleRestoreFileCover,
    handleUndoCoverChange,
    prepareAlbumCoverLayout,
    revealLocalCovers,
    lyricsLoadingIds,
    lyricsErrors,
    autoSearchedLyricsIdsRef,
    fetchLyricsForTrack,
    enqueueLyricsPrefetch,
    isBatchDownloadingLyrics,
    handleDownloadAllMissingLyrics,
  };
}
