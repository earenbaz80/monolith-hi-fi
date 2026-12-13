import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react';
import { Loader2, Moon, Pause, Play, SkipBack, SkipForward, Sun } from 'lucide-react';
import { HiFiAudioEngine } from './audio/hifiEngine';
import { AmbientGlow } from './components/AmbientGlow';
import { AutoScrollText } from './components/AutoScrollText';
import { CyberOledScreen } from './components/CyberOledScreen';
import { QueuePanel } from './components/QueuePanel';
import { HardwareDeck } from './components/HardwareDeck';
import { SleepTimerBadge } from './components/SleepTimerBadge';
import {
  applyPlaylistRestore,
  buildLibraryBackup,
  parseLibraryBackup,
  planLibraryRestore,
  summarizeLibraryRestore,
} from './utils/libraryBackup';
import type {
  LibraryBackupStatus,
  LibraryRestorePlan,
  RestoreSummary,
} from './utils/libraryBackup';
import {
  leavesAlbum,
  SLEEP_FADE_MS,
  SLEEP_FADE_SECONDS,
  sleepTimerMinutes,
  sleepTimerRemainingMs as computeSleepTimerRemaining,
} from './utils/sleepTimer';
import type { SleepTimerChoice } from './utils/sleepTimer';
import {
  appChromeAvailable,
  getStatusBarVisible as readStatusBarVisible,
  getSystemInsets,
  setStatusBarVisible as applyStatusBarVisible,
} from './services/appChrome';
import type { AlbumFocus } from './services/librarySearch';
import { loadLyricsAppUrl, openLyricsApp, saveLyricsAppUrl } from './services/lyricsApp';
import {
  applyBackupSettings,
  downloadLibraryBackup,
  readBackupSettings,
} from './services/libraryBackupFile';
import { DEFAULT_UPDATE_FEED_URL, NATIVE_UPDATE_FEED_URL } from './config/appInfo';
import { DeepOledPreference, DeepOledProvider } from './context/DeepOledContext';
import { LanguageProvider, useI18n } from './context/LanguageContext';
import { useEqSettings } from './hooks/useEqSettings';
import { useBuds } from './hooks/useBuds';
import { useLocalLibrary } from './hooks/useLocalLibrary';
import { usePlaybackQueue } from './hooks/usePlaybackQueue';
import {
  checkForAppUpdates,
  UpdateCheckResult,
  UpdateStatus,
} from './services/updateChecker';
import { ActiveTab, Playlist, RecentPlaybackEntry } from './types/audio';
import { handleBackGesture } from './utils/backGesture';
import {
  isOutputSelectionSupported,
  listOutputDevices,
  loadStoredOutputDevice,
  OutputDevice,
  storeOutputDevice,
} from './utils/outputDevices';
import { isCapacitorNative, isElectron } from './utils/platform';
import { isDarkTheme, loadStoredTheme, ThemeId } from './utils/theme';
import { DEFAULT_WAVE_STYLE, parseWaveStyle, WaveStyle } from './utils/waveStyle';
import {
  loadStoredTransportFrame,
  loadStoredTransportScale,
  TRANSPORT_FRAME_STORAGE_KEY,
  TRANSPORT_SCALE_STORAGE_KEY,
  type TransportFrame,
  type TransportScale,
} from './utils/transportAppearance';
import { FAVORITES_STORAGE_KEY, parseFavoriteIds, toggleFavoriteId } from './utils/favorites';
import { spectrumNormalizationGain } from './utils/spectrumNormalization';

// Secondary views are split into their own chunks: the player deck is the only
// screen needed for first paint, and each panel is a large tree of its own.
const LibraryPanel = lazy(() =>
  import('./components/LibraryPanel').then((m) => ({ default: m.LibraryPanel }))
);
const EqPanel = lazy(() =>
  import('./components/EqPanel').then((m) => ({ default: m.EqPanel }))
);
const SpectrumConsole = lazy(() =>
  import('./components/SpectrumConsole').then((m) => ({ default: m.SpectrumConsole }))
);
const LyricsPanel = lazy(() =>
  import('./components/LyricsPanel').then((m) => ({ default: m.LyricsPanel }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

function LazyPanelFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex-1 min-h-[200px] flex items-center justify-center"
    >
      <Loader2 className="w-5 h-5 text-[var(--signal)] animate-spin" aria-hidden="true" />
      <span className="sr-only">Cargando…</span>
    </div>
  );
}

/** Renders a code-split panel behind its own Suspense boundary. */
function SuspensePanel<P extends object>({
  component: Component,
  ...props
}: P & { component: React.ComponentType<P> }) {
  return (
    <Suspense fallback={<LazyPanelFallback />}>
      <Component {...(props as P)} />
    </Suspense>
  );
}

const PLAYLISTS_STORAGE_KEY = 'monolith-playlists-v1';
const ACTIVE_PLAYLIST_STORAGE_KEY = 'monolith-active-playlist-v1';
const RECENT_PLAYBACK_STORAGE_KEY = 'monolith-recent-playback-v1';
const AUTO_UPDATE_STORAGE_KEY = 'monolith-auto-update-v1';
const UPDATE_FEED_STORAGE_KEY = 'monolith-update-feed-v1';
const UPDATE_CHECK_STORAGE_KEY = 'monolith-update-check-v1';
// The feed only changes on a release, so one lookup a day is enough. Before
// this, every app start paid for the same request.
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const HAPTIC_FEEDBACK_STORAGE_KEY = 'monolith-haptic-feedback-v1';
const STATUS_BAR_STORAGE_KEY = 'monolith-status-bar-visible-v1';
const WAVE_STYLE_STORAGE_KEY = 'monolith-wave-style-v1';
const OLED_DEPTH_STORAGE_KEY = 'monolith-oled-depth-v1';
// Shared idle frame: analyser callbacks run every animation frame, so returning a
// fresh buffer per call would allocate thousands of arrays per minute.
const EMPTY_ANALYSER_FRAME = new Uint8Array(128);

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

interface StoredUpdateCheck {
  /** The feed that answered: another feed's record says nothing about this one. */
  feed: string;
  checkedAt: number;
  result: UpdateCheckResult;
}

/**
 * The last check that reached `feed`. It backs the 24-hour throttle: skipping
 * the request must not hide an update the previous check already found. A
 * record from a different feed is dropped instead of inherited, so writing a
 * new URL in Settings checks it at once rather than a day later.
 */
function readStoredUpdateCheck(feed: string): StoredUpdateCheck | null {
  try {
    const raw = localStorage.getItem(UPDATE_CHECK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredUpdateCheck;
    if (!parsed || typeof parsed.checkedAt !== 'number' || !parsed.result) return null;
    if (parsed.feed !== feed) {
      localStorage.removeItem(UPDATE_CHECK_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clearStoredUpdateCheck(): void {
  try {
    localStorage.removeItem(UPDATE_CHECK_STORAGE_KEY);
  } catch {
    // Storage can be blocked; there is nothing to clear then.
  }
}

function writeStoredUpdateCheck(feed: string, result: UpdateCheckResult): void {
  try {
    localStorage.setItem(
      UPDATE_CHECK_STORAGE_KEY,
      JSON.stringify({ feed, checkedAt: result.checkedAt, result })
    );
  } catch {
    // Storage can be blocked or full; the notice then lasts the session.
  }
}

function loadInitialPlaylists(): Playlist[] {
  try {
    const raw = localStorage.getItem(PLAYLISTS_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is Playlist =>
            item &&
            typeof item.id === 'string' &&
            typeof item.name === 'string' &&
            Array.isArray(item.trackIds)
        );
      }
    }
  } catch {
    // ignore storage errors
  }
  // The seeded list belongs to the demo library, which release builds do not
  // ship: a fresh install starts with no playlists at all.
  if (!import.meta.env.DEV) return [];
  const now = Date.now();
  return [
    {
      id: 'pl-referencia',
      name: 'Sesión Referencia',
      trackIds: ['trk-01', 'trk-03', 'trk-04'],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function loadInitialActivePlaylistId(initialPlaylists: Playlist[]): string {
  try {
    const saved = localStorage.getItem(ACTIVE_PLAYLIST_STORAGE_KEY);
    if (saved === 'all' || (saved && initialPlaylists.some((p) => p.id === saved))) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'all';
}

function loadInitialRecentPlayback(): RecentPlaybackEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_PLAYBACK_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is RecentPlaybackEntry =>
            item &&
            typeof item.trackId === 'string' &&
            typeof item.playedAt === 'number' &&
            typeof item.resumeAt === 'number'
        );
      }
    }
  } catch {
    // ignore storage errors
  }
  if (!import.meta.env.DEV) return [];
  const now = Date.now();
  return [
    { trackId: 'trk-01', playedAt: now - 4 * 60 * 1000, resumeAt: 72, playlistId: 'pl-referencia' },
    { trackId: 'trk-03', playedAt: now - 28 * 60 * 1000, resumeAt: 46, playlistId: 'pl-referencia' },
    { trackId: 'trk-02', playedAt: now - 2 * 60 * 60 * 1000, resumeAt: 0, playlistId: 'all' },
  ];
}

function MonolithApp() {
  const shouldReduceMotion = useReducedMotion();
  const { dir, t } = useI18n();
  const engineRef = useRef<HiFiAudioEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const relinkSourcesRef = useRef<(() => void) | null>(null);
  // Shared mirrors: the library restores state before the player exists.
  const currentTrackIdRef = useRef<string>('');
  const isPlayingRef = useRef<boolean>(false);
  const playbackRef = useRef<ReturnType<typeof usePlaybackQueue> | null>(null);

  const [sampleRate, setSampleRate] = useState<number>(48000);
  /** Rate the browser was asked for, to tell a native graph from a resampled one. */
  const [requestedSampleRate, setRequestedSampleRate] = useState<number | null>(null);
  /** Output device the graph plays into; null follows the system default. */
  const [outputDeviceId, setOutputDeviceId] = useState<string | null>(() => loadStoredOutputDevice());
  const [outputDevices, setOutputDevices] = useState<OutputDevice[]>([]);
  const [outputDeviceError, setOutputDeviceError] = useState<boolean>(false);
  const outputSelectionSupported = isOutputSelectionSupported();
  // Paired earbuds: the socket stays open for the session, not just while the
  // settings panel that shows the battery is mounted.
  const buds = useBuds();
  const [activeTab, setActiveTab] = useState<ActiveTab>('player');
  // Unfolded foldable / tablet: the window is wide and tall enough for two
  // panes, so the deck keeps one and the chosen panel rides beside it instead
  // of replacing it. The stylesheet owns that decision -- the query that lays
  // the row out is the one that sets `--two-pane` -- and the app only reads it
  // back, so the render cannot split a window the CSS still stacks. The folded
  // phone (cover screen 475x751) and the short landscape phone (734x338) stay
  // on their single-pane rules. Republished with the height below.
  const [twoPane, setTwoPane] = useState<boolean>(readsTwoPane);
  const [showLyrics, setShowLyrics] = useState<boolean>(false);

  // Stable identity so the EQ hook keeps its callbacks between renders.
  const getEngineInstance = useCallback(() => engineRef.current, []);

  const refreshOutputDevices = useCallback(async () => {
    if (!isOutputSelectionSupported()) return;
    try {
      setOutputDevices(await listOutputDevices());
    } catch {
      setOutputDevices([]);
    }
  }, []);

  const handleSelectOutputDevice = useCallback(
    async (deviceId: string) => {
      const previous = outputDeviceId;
      const next = deviceId ? deviceId : null;
      const engine = engineRef.current;

      // Nothing is playing yet: the engine is built later and takes the id then.
      if (!engine) {
        setOutputDeviceId(next);
        storeOutputDevice(next);
        return;
      }

      const applied = await engine.setOutputDevice(next);
      // A device the browser refuses must not stay selected: the deck would
      // name an output the signal never reaches.
      if (!applied) {
        void engine.setOutputDevice(previous);
        setOutputDeviceError(true);
        return;
      }
      setOutputDeviceId(next);
      storeOutputDevice(next);
      setOutputDeviceError(false);
    },
    [outputDeviceId]
  );

  const outputDeviceLabel = useMemo(() => {
    if (!outputSelectionSupported) return null;
    if (!outputDeviceId) return t.settings.outputDefault;
    const index = outputDevices.findIndex((device) => device.deviceId === outputDeviceId);
    if (index >= 0) return outputDevices[index].label || `#${index + 1}`;
    // The saved device is gone (unplugged) or the browser still hides its name.
    return `#${outputDeviceId.slice(0, 4)}`;
  }, [outputSelectionSupported, outputDeviceId, outputDevices, t.settings.outputDefault]);

  // Names only appear once the browser grants a permission, and devices come
  // and go (a USB DAC plugged in, Bluetooth connected), so the list is read on
  // mount and again whenever the browser says the device set changed.
  useEffect(() => {
    void (async () => {
      if (!isOutputSelectionSupported()) return;
      let devices: OutputDevice[] = [];
      try {
        devices = await listOutputDevices();
      } catch {
        devices = [];
      }
      setOutputDevices(devices);

      // A device saved in an earlier session may be gone: the deck must not keep
      // naming an output the signal will never reach. An empty list means the
      // browser is still hiding the devices, so the choice is left alone.
      const stored = loadStoredOutputDevice();
      if (stored && devices.length > 0 && !devices.some((device) => device.deviceId === stored)) {
        setOutputDeviceId(null);
        storeOutputDevice(null);
      }
    })();

    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const onDeviceChange = () => void refreshOutputDevices();
    media.addEventListener('devicechange', onDeviceChange);
    return () => media.removeEventListener('devicechange', onDeviceChange);
  }, [refreshOutputDevices]);
  const {
    eqGains,
    activePresetId,
    pureDirect,
    analogWarmth,
    changeEqBand: handleChangeEqBand,
    selectEqPreset: handleSelectEqPreset,
    resetEq: handleResetEq,
    togglePureDirect: handleTogglePureDirect,
    toggleAnalogWarmth: handleToggleAnalogWarmth,
    selectDspProfile: handleSelectDspProfile,
    toggleBiometricMode: handleToggleBiometricMode,
  } = useEqSettings(getEngineInstance);

  const initialPlaylistsRef = useRef<Playlist[] | null>(null);
  if (!initialPlaylistsRef.current) {
    initialPlaylistsRef.current = loadInitialPlaylists();
  }
  const [playlists, setPlaylists] = useState<Playlist[]>(() => initialPlaylistsRef.current ?? []);
  const [libraryBackupStatus, setLibraryBackupStatus] = useState<LibraryBackupStatus>({
    kind: 'idle',
  });
  const [libraryBackupBusy, setLibraryBackupBusy] = useState(false);
  /** A parsed file waiting for the user to confirm what it would write. */
  const [pendingLibraryRestore, setPendingLibraryRestore] = useState<{
    plan: LibraryRestorePlan;
    summary: RestoreSummary;
  } | null>(null);
  const [activePlaylistId, setActivePlaylistId] = useState<string>(() =>
    loadInitialActivePlaylistId(initialPlaylistsRef.current ?? [])
  );
  const [recentHistory, setRecentHistory] = useState<RecentPlaybackEntry[]>(() =>
    loadInitialRecentPlayback()
  );
  const [savedPlaylistId, setSavedPlaylistId] = useState<string | null>(null);
  const savedNoticeTimerRef = useRef<number | null>(null);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) ?? null,
    [activePlaylistId, playlists]
  );

  const handleToggleLyrics = useCallback(() => {
    setShowLyrics((prev) => !prev);
  }, []);

  const library = useLocalLibrary({
    engineRef,
    currentTrackIdRef,
    isPlayingRef,
    relinkSourcesRef,
    folderInputRef,
    activePlaylistId,
    setPlaylists,
    setRecentHistory,
    sampleRate,
    // Both callbacks reach into the player through a ref: the library mounts
    // its restore pass before the player below exists.
    onTrackRemoved: (trackId, remaining) => {
      const player = playbackRef.current;
      if (!player) return;
      if (trackId === player.currentTrackId && remaining.length > 0) {
        player.playTrackById(remaining[0].id, 0);
      }
    },
    onRestoreCurrentTrack: (trackId, trackDuration) => {
      playbackRef.current?.restoreTrack(trackId, trackDuration);
    },
  });

  /**
   * Sleep timer. The timed modes hold a deadline and fade through the engine's
   * own ramp; the end modes give the stop to the queue, which turns the next
   * automatic advance into a pause instead of the next song.
   */
  const [sleepTimer, setSleepTimer] = useState<SleepTimerChoice>('off');
  const [sleepTimerStartedAt, setSleepTimerStartedAt] = useState<number | null>(null);
  const [sleepTimerRemainingMs, setSleepTimerRemainingMs] = useState<number | null>(null);
  /** The ramp runs once per selection: the window stays open for many ticks. */
  const sleepFadeStartedRef = useRef(false);
  /**
   * Only the settings panel draws the countdown, so the timed sleep effect
   * below asks for a render only while this is open. Declared up here because
   * that effect's dependency array is evaluated before the panel's own block.
   */
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);

  const handleSleepTimerStop = useCallback(() => {
    playbackRef.current?.handlePause();
    sleepFadeStartedRef.current = false;
    setSleepTimer('off');
    setSleepTimerStartedAt(null);
    setSleepTimerRemainingMs(null);
  }, []);

  const handleSelectSleepTimer = useCallback((choice: SleepTimerChoice) => {
    sleepFadeStartedRef.current = false;
    setSleepTimer(choice);
    if (choice === 'off') {
      setSleepTimerStartedAt(null);
      setSleepTimerRemainingMs(null);
      return;
    }
    setSleepTimerStartedAt(Date.now());
    const minutes = sleepTimerMinutes(choice);
    setSleepTimerRemainingMs(minutes === null ? null : minutes * 60_000);
  }, []);

  const playback = usePlaybackQueue({
    engineRef,
    currentTrackIdRef,
    isPlayingRef,
    tracks: library.tracks,
    activePlaylistId,
    activePlaylist,
    eqGains,
    pureDirect,
    analogWarmth,
    sampleRate,
    setSampleRate,
    setRequestedSampleRate,
    outputDeviceId,
    setRecentHistory,
    relinkSourcesRef,
    resolveTrackSource: library.ensureLocalTrackSource,
    onToggleLyrics: handleToggleLyrics,
    onTrackStarted: library.handleTrackStarted,
    sleepTimer,
    onSleepStop: handleSleepTimerStop,
  });

  // Mirror the player for callbacks that outlive a single render (the library's
  // restore/remove handlers). It has to happen in an effect, not while
  // rendering: mutating a ref during render is a side effect React is free to
  // repeat (StrictMode renders twice) or to discard entirely when a render is
  // interrupted, which would leave the ref pointing at closures from a render
  // that never committed.
  //
  // Running after mount is still early enough: the only consumer that could beat
  // it is the library's hydration pass, and that one awaits
  // `loadAllLocalTracks()` (an IndexedDB round trip) before reading the ref, so
  // it always resumes after every mount effect has already run and the ref is
  // populated.
  useEffect(() => {
    playbackRef.current = playback;
  }, [playback]);

  const {
    currentTrack,
    currentTrackId,
    isPlaying,
    currentTime,
    duration,
    volume,
    gainMode,
    autoGain,
    autoGainTrimDb,
    perceivedLufs,
    crossfadeDuration,
    shuffle,
    setShuffle,
    repeat,
    setRepeat,
    playbackQueue,
    handleQueueMove,
    handleQueueRemove,
    handlePlayNext,
    handleAddToQueue,
    handleAddTracksToQueue,
    playTrackById,
    handleNext,
    handlePrev,
    handleStepTrack,
    handleTogglePlay,
    handleSeek,
    handleVolumeChange,
    handleSelectGainMode,
    handleCycleGainMode,
    handleToggleAutoGain,
    handleChangeCrossfadeDuration,
    upcomingTrack,
    deepOled,
    setDeepOledPreference,
  } = playback;

  // Timed sleep modes: a wall clock, so pausing the music does not pause the
  // timer. The ramp fires once, in the last SLEEP_FADE_SECONDS before zero.
  useEffect(() => {
    if (sleepTimer === 'off' || sleepTimerStartedAt === null) return;
    if (sleepTimerMinutes(sleepTimer) === null) return;
    const tick = () => {
      const remaining = computeSleepTimerRemaining(sleepTimer, sleepTimerStartedAt, Date.now());
      // The countdown is a settings-only readout: writing it with the panel shut
      // re-rendered the whole console twice a second for a number nobody could
      // see. Opening the panel re-runs this effect, so its first tick fills the
      // value in; the ramp check below keeps its 500 ms cadence either way.
      if (isSettingsOpen) setSleepTimerRemainingMs(remaining);
      if (remaining === null || remaining > SLEEP_FADE_MS) return;
      if (!sleepFadeStartedRef.current) {
        sleepFadeStartedRef.current = true;
        engineRef.current?.fadeOutAndPause(SLEEP_FADE_SECONDS, handleSleepTimerStop);
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [handleSleepTimerStop, isSettingsOpen, sleepTimer, sleepTimerStartedAt]);

  // End-of-track modes: the last seconds of the song carry the ramp, which lands
  // exactly where the track ends. The queue then refuses to advance past it.
  const sleepEndsWithTrack =
    sleepTimer === 'track' || (sleepTimer === 'album' && leavesAlbum(currentTrack, upcomingTrack));
  const trackRemainingMs = duration > 0 ? Math.max(0, (duration - currentTime) * 1000) : null;
  useEffect(() => {
    if (!sleepEndsWithTrack || !isPlaying || trackRemainingMs === null) return;
    if (trackRemainingMs > SLEEP_FADE_MS || sleepFadeStartedRef.current) return;
    sleepFadeStartedRef.current = true;
    engineRef.current?.fadeOutAndPause(SLEEP_FADE_SECONDS, handleSleepTimerStop);
  }, [handleSleepTimerStop, isPlaying, sleepEndsWithTrack, trackRemainingMs]);

  const {
    tracks,
    pendingSourceCount,
    libraryFolders,
    isScanningLibrary,
    safScanProgress,
    libraryPermissionPending,
    missingTrackCount,
    libraryHealth,
    refreshLibraryHealth,
    importProgress,
    handleCancelImport,
    handleRemoveMissingTracks,
    handleRestoreLibraryBackup,
    bulkRefreshPendingCount,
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
    handleBackfillTrackNumbers,
    trackNumberBackfillProgress,
    trackNumberBackfillSummary,
    isBackfillingTrackNumbers,
    handleRemoveLibraryFolder,
    handleRemoveTrack,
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
    isBatchDownloadingLyrics,
    handleDownloadAllMissingLyrics,
  } = library;

  // The settings sheet is always mounted, so these two counts are derived once
  // per library change rather than on every render of the shell.
  const missingCoverCount = useMemo(
    () => tracks.filter((trk) => !trk.coverUrl).length,
    [tracks]
  );
  const missingLyricsCount = useMemo(
    () => tracks.filter((trk) => !trk.lyrics && !trk.syncedLyrics).length,
    [tracks]
  );

  // The deck shows the art of what is playing: the library keeps the picture
  // and hands it over when the track becomes the current one.
  useEffect(() => {
    if (currentTrack?.id) revealLocalCovers([currentTrack.id]);
  }, [currentTrack?.id, revealLocalCovers]);

  const handleOpenTrackLyrics = useCallback(
    (trackId: string) => {
      if (trackId !== currentTrackId) {
        playTrackById(trackId, 0);
      }
      setShowLyrics(true);
      setActiveTab('player');
      const target = tracks.find((t) => t.id === trackId);
      if (target && !target.lyrics && !target.syncedLyrics) {
        autoSearchedLyricsIdsRef.current.add(target.id);
        void fetchLyricsForTrack(target);
      }
    },
    [autoSearchedLyricsIdsRef, currentTrackId, fetchLyricsForTrack, playTrackById, tracks]
  );

  // Persistence lives in the player hook, next to the state it mirrors.
  const handleSetDeepOledPreference = useCallback(
    (pref: DeepOledPreference) => setDeepOledPreference(pref),
    [setDeepOledPreference]
  );

  const handleCycleDeepOledPreference = useCallback(() => {
    setDeepOledPreference((prev) => (prev === 'auto' ? 'on' : prev === 'on' ? 'off' : 'auto'));
  }, [setDeepOledPreference]);

  const deepOledContextValue = useMemo(
    () => ({
      active: deepOled.active,
      preference: deepOled.preference,
      reason: deepOled.reason,
      batteryLevel: deepOled.batteryLevel,
      batteryCharging: deepOled.batteryCharging,
      setPreference: handleSetDeepOledPreference,
      cyclePreference: handleCycleDeepOledPreference,
    }),
    [
      deepOled.active,
      deepOled.batteryCharging,
      deepOled.batteryLevel,
      deepOled.preference,
      deepOled.reason,
      handleCycleDeepOledPreference,
      handleSetDeepOledPreference,
    ]
  );

  useEffect(() => {
    try {
      localStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists));
    } catch {
      // ignore storage errors
    }
  }, [playlists]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_PLAYLIST_STORAGE_KEY, activePlaylistId);
    } catch {
      // ignore storage errors
    }
  }, [activePlaylistId]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_PLAYBACK_STORAGE_KEY, JSON.stringify(recentHistory));
    } catch {
      // ignore storage errors
    }
  }, [recentHistory]);

  useEffect(() => {
    return () => {
      if (savedNoticeTimerRef.current !== null) {
        window.clearTimeout(savedNoticeTimerRef.current);
      }
    };
  }, []);

  const [theme, setTheme] = useState<ThemeId>(loadStoredTheme);
  const isDark = isDarkTheme(theme);
  /** Header/deck shortcut: flips between the two studio schemes. */
  const toggleStudioTheme = () =>
    setTheme((current) => (current === 'light' ? 'dark' : 'light'));

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.dataset.theme = theme;
    try {
      localStorage.setItem('monolith-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [isDark, theme]);

  // Settings Menu & Automatic/Manual Update Checker state
  const [isQueueOpen, setIsQueueOpen] = useState<boolean>(false);
  /** Record opened from a cover: the library shows that album alone. */
  const [albumFocus, setAlbumFocus] = useState<AlbumFocus | null>(null);
  /** Third-party lyrics app: URL template the Lyrics key opens when held. */
  const [lyricsAppUrl, setLyricsAppUrl] = useState<string>(() => loadLyricsAppUrl());
  const [hapticFeedback, setHapticFeedback] = useState<boolean>(() =>
    loadInitialBooleanSetting(HAPTIC_FEEDBACK_STORAGE_KEY, true)
  );

  useEffect(() => {
    document.documentElement.classList.toggle('haptics-disabled', !hapticFeedback);
    try {
      localStorage.setItem(HAPTIC_FEEDBACK_STORAGE_KEY, String(hapticFeedback));
    } catch {
      // ignore storage errors
    }
  }, [hapticFeedback]);

  const handleToggleHapticFeedback = useCallback(() => {
    setHapticFeedback((prev) => !prev);
  }, []);

  // The phone's own status bar (clock, battery, notifications) sits over a deck
  // that is drawn edge to edge as hardware, so it is hidden unless asked for.
  const [statusBarVisible, setStatusBarVisible] = useState<boolean>(() =>
    loadInitialBooleanSetting(STATUS_BAR_STORAGE_KEY, false)
  );
  const statusBarOptionAvailable = appChromeAvailable();
  /** Space the visible system bar takes at the top, in CSS pixels. */
  const [statusBarInset, setStatusBarInset] = useState<number>(0);

  useEffect(() => {
    // The chassis outside this div sizes itself against the viewport, so the
    // strip the bar takes is published as a variable it can subtract.
    document.documentElement.style.setProperty('--app-inset-top', `${statusBarInset}px`);
  }, [statusBarInset]);

  useEffect(() => {
    // Android's back gesture. A swipe from either edge arrives here first: it
    // closes whatever is on top, then returns to the deck. On the deck it leaves
    // the event alone and the native side swallows it, so no swipe ends the app.
    // The decision lives in `backGesture`, which also keeps the Settings panel
    // up while the disc-number pass runs.
    const onBackGesture = (event: Event) => {
      handleBackGesture(
        event,
        { isSettingsOpen, isQueueOpen, activeTab, isBackfillingTrackNumbers },
        {
          closeSettings: () => setIsSettingsOpen(false),
          closeQueue: () => setIsQueueOpen(false),
          showPlayer: () => setActiveTab('player'),
        }
      );
    };
    window.addEventListener('monolith:back', onBackGesture);
    return () => window.removeEventListener('monolith:back', onBackGesture);
  }, [isSettingsOpen, isQueueOpen, activeTab, isBackfillingTrackNumbers]);

  useEffect(() => {
    // The deck is the phone's screen, so it is sized to the window it is really
    // painted in rather than to 100dvh: the WebView's layout viewport runs a
    // fraction past innerHeight, and rounding four nested boxes up left the
    // document at 741 over a 734 viewport with the dock 2px under the frame.
    // innerHeight is whole CSS pixels and follows the real window.
    //
    // The window is not fixed either: opening or closing the Fold swaps the
    // display under the app, and the height and the split (read from the
    // stylesheet, which decides it) are republished together. `resize` is the
    // one signal both changes reach the WebView through -- but it fires while
    // the canvas still reports the old size, so the publish also runs on the
    // next frame, after layout has caught up. Reading only inside the event
    // left the chassis at the previous height with the wrong split.
    const publishViewport = () => {
      const height = window.innerHeight;
      if (!Number.isFinite(height) || height <= 0) return;
      document.documentElement.style.setProperty('--app-vh', `${Math.round(height)}px`);
      setTwoPane(readsTwoPane());
    };
    let settleFrame = 0;
    const onViewportChange = () => {
      publishViewport();
      cancelAnimationFrame(settleFrame);
      settleFrame = requestAnimationFrame(publishViewport);
    };
    publishViewport();
    window.addEventListener('resize', onViewportChange);
    return () => {
      cancelAnimationFrame(settleFrame);
      window.removeEventListener('resize', onViewportChange);
    };
  }, []);

  useEffect(() => {
    // The strip the navigation bar takes, published for the chassis. The WebView
    // is edge to edge and `env(safe-area-inset-bottom)` lies here: with the
    // three-button bar drawn over the deck it still reported the 16px gesture
    // handle, so the dock's labels sat under the buttons. The window's own
    // insets are the honest source, and only a strip that takes taps counts:
    // the gesture handle is one the deck's own air already clears.
    let cancelled = false;
    const publishNavBar = async () => {
      const insets = await getSystemInsets();
      if (cancelled) return;
      // A navigation bar reports both numbers; a stale Android state reports
      // only the gesture handle (16px), which is not a bar and is not reserved.
      const strip = insets ? Math.max(insets.tappableBottom, insets.bottom) : 0;
      const bottom = strip >= 24 ? Math.round(strip) : 0;
      const root = document.documentElement;
      root.style.setProperty('--app-inset-bottom', `${bottom}px`);
      if (bottom > 0) root.setAttribute('data-nav-bar', '');
      else root.removeAttribute('data-nav-bar');
    };
    void publishNavBar();
    window.addEventListener('resize', publishNavBar);
    window.addEventListener('orientationchange', publishNavBar);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', publishNavBar);
      window.removeEventListener('orientationchange', publishNavBar);
    };
  }, []);

  useEffect(() => {
    // Native keeps its own copy: MainActivity applies it before the first frame,
    // so the bar is never painted and then taken away. The WebView is edge to
    // edge, so the space it takes is reserved here.
    let cancelled = false;
    void (async () => {
      const state = await applyStatusBarVisible(statusBarVisible);
      if (!cancelled) setStatusBarInset(normalizedInset(state?.insetTop));
    })();
    try {
      localStorage.setItem(STATUS_BAR_STORAGE_KEY, String(statusBarVisible));
    } catch {
      // ignore storage errors
    }
    return () => {
      cancelled = true;
    };
  }, [statusBarVisible]);

  useEffect(() => {
    void (async () => {
      const stored = await readStatusBarVisible();
      if (!stored) return;
      setStatusBarVisible(stored.visible);
      setStatusBarInset(stored.insetTop);
    })();
  }, []);

  const handleToggleStatusBar = useCallback(() => {
    setStatusBarVisible((prev) => !prev);
  }, []);

  const [waveStyle, setWaveStyle] = useState<WaveStyle>(() => {
    try {
      return parseWaveStyle(localStorage.getItem(WAVE_STYLE_STORAGE_KEY));
    } catch {
      return DEFAULT_WAVE_STYLE;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(WAVE_STYLE_STORAGE_KEY, waveStyle);
    } catch {
      // ignore storage errors
    }
  }, [waveStyle]);

  // Transport appearance: one factor for the keys and one plate shape. Both
  // default to the bare deck, so an install that never opens the setting looks
  // exactly as it did before.
  const [transportScale, setTransportScale] = useState<TransportScale>(
    loadStoredTransportScale
  );

  useEffect(() => {
    try {
      localStorage.setItem(TRANSPORT_SCALE_STORAGE_KEY, transportScale);
    } catch {
      // ignore storage errors
    }
  }, [transportScale]);

  const [transportFrame, setTransportFrame] = useState<TransportFrame>(
    loadStoredTransportFrame
  );

  useEffect(() => {
    try {
      localStorage.setItem(TRANSPORT_FRAME_STORAGE_KEY, transportFrame);
    } catch {
      // ignore storage errors
    }
  }, [transportFrame]);

  // Favourites are ids, persisted the same way as the wave style: one small
  // list that only the deck and the library filter read.
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      return parseFavoriteIds(localStorage.getItem(FAVORITES_STORAGE_KEY));
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favoriteIds));
    } catch {
      // ignore storage errors
    }
  }, [favoriteIds]);

  const handleToggleFavorite = useCallback((trackId: string) => {
    setFavoriteIds((prev) => toggleFavoriteId(prev, trackId));
  }, []);

  const [oledDepthMode, setOledDepthMode] = useState<boolean>(() =>
    loadInitialBooleanSetting(OLED_DEPTH_STORAGE_KEY, false)
  );

  useEffect(() => {
    document.documentElement.classList.toggle('oled-depth-active', oledDepthMode);
    try {
      localStorage.setItem(OLED_DEPTH_STORAGE_KEY, String(oledDepthMode));
    } catch {
      // ignore storage errors
    }
  }, [oledDepthMode]);

  const handleToggleOledDepthMode = useCallback(() => {
    setOledDepthMode((prev) => !prev);
  }, []);
  const [autoUpdateCheck, setAutoUpdateCheck] = useState<boolean>(() => {
    // The desktop shell updates through its installer, so the feed there would
    // only cost a request. The APK does check: it reads the published feed from
    // GitHub, since its own bundled copy can only describe itself.
    if (isElectron()) return false;
    return loadInitialBooleanSetting(AUTO_UPDATE_STORAGE_KEY, true);
  });
  const [updateFeedUrl, setUpdateFeedUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(UPDATE_FEED_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {
      // ignore storage errors
    }
    return isCapacitorNative() ? NATIVE_UPDATE_FEED_URL : DEFAULT_UPDATE_FEED_URL;
  });
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle');
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const updateCheckInFlightRef = useRef<boolean>(false);
  const lastAutoCheckAtRef = useRef<number>(0);

  const handleToggleAutoUpdateCheck = useCallback(() => {
    setAutoUpdateCheck((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTO_UPDATE_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const runUpdateCheck = useCallback(
    async (overrideFeedUrl?: string) => {
      if (updateCheckInFlightRef.current) return;
      updateCheckInFlightRef.current = true;
      setUpdateStatus('checking');
      const feed = overrideFeedUrl ?? updateFeedUrl;
      try {
        const result = await checkForAppUpdates(feed);
        lastAutoCheckAtRef.current = result.checkedAt;
        setUpdateResult(result);
        setUpdateStatus(result.status);
        // A failed check (no network) must not silence the next start: only a
        // reply from the feed counts for the throttle, and only for that feed.
        if (result.status !== 'error') writeStoredUpdateCheck(feed, result);
      } finally {
        updateCheckInFlightRef.current = false;
      }
    },
    [updateFeedUrl]
  );

  const handleSaveUpdateFeedUrl = useCallback(
    (url: string) => {
      const trimmed = url.trim() || DEFAULT_UPDATE_FEED_URL;
      const changed = trimmed !== updateFeedUrl;
      setUpdateFeedUrl(trimmed);
      try {
        localStorage.setItem(UPDATE_FEED_STORAGE_KEY, trimmed);
      } catch {
        // ignore storage errors
      }
      // A different feed starts from nothing: the old record's throttle was
      // about another URL, and its notice names another release.
      if (changed) {
        clearStoredUpdateCheck();
        lastAutoCheckAtRef.current = 0;
        setUpdateResult(null);
        setUpdateStatus('idle');
      }
      void runUpdateCheck(trimmed);
    },
    [runUpdateCheck, updateFeedUrl]
  );

  useEffect(() => {
    if (!autoUpdateCheck) return;
    const stored = readStoredUpdateCheck(updateFeedUrl);
    if (stored) {
      lastAutoCheckAtRef.current = stored.checkedAt;
      // Show what the last check found instead of forgetting it for a day.
      if (stored.result.status === 'available') {
        setUpdateResult(stored.result);
        setUpdateStatus('available');
      }
    }
    if (stored && Date.now() - stored.checkedAt < UPDATE_CHECK_INTERVAL_MS) return;

    const timerId = window.setTimeout(() => {
      // Saving a feed checks it at once, so by the time this fires the record
      // can already be fresh: the throttle is read again rather than trusted
      // from when the effect started, or the app pays for a second request.
      const fresh = readStoredUpdateCheck(updateFeedUrl);
      if (fresh && Date.now() - fresh.checkedAt < UPDATE_CHECK_INTERVAL_MS) {
        lastAutoCheckAtRef.current = fresh.checkedAt;
        return;
      }
      void runUpdateCheck();
    }, 2500);

    const onOnline = () => {
      if (Date.now() - lastAutoCheckAtRef.current > 60 * 60 * 1000) {
        void runUpdateCheck();
      }
    };
    window.addEventListener('online', onOnline);

    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('online', onOnline);
    };
  }, [autoUpdateCheck, runUpdateCheck]);

  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
    };
  }, []);
  // Automatically fetch lyrics from internet when Lyrics view is open and track lacks offline lyrics
  useEffect(() => {
    // The empty library has no track to search for: without an id the panel used
    // to announce that nothing was found for a song that does not exist.
    if (!currentTrack.id) return;
    if (!autoFetchMetadata) return;
    if (!showLyrics) return;
    if (currentTrack.lyrics || currentTrack.syncedLyrics) return;
    if (lyricsLoadingIds.has(currentTrack.id)) return;
    if (autoSearchedLyricsIdsRef.current.has(currentTrack.id)) return;

    autoSearchedLyricsIdsRef.current.add(currentTrack.id);
    void fetchLyricsForTrack(currentTrack);
  }, [autoFetchMetadata, currentTrack, fetchLyricsForTrack, lyricsLoadingIds, showLyrics]);
  const handleClearRecentHistory = useCallback(() => {
    setRecentHistory([]);
  }, []);

  const triggerSavedNotice = useCallback((playlistId: string) => {
    setSavedPlaylistId(playlistId);
    if (savedNoticeTimerRef.current !== null) {
      window.clearTimeout(savedNoticeTimerRef.current);
    }
    savedNoticeTimerRef.current = window.setTimeout(() => {
      setSavedPlaylistId(null);
      savedNoticeTimerRef.current = null;
    }, 2200);
  }, []);

  const handleCreatePlaylist = useCallback(
    (name: string, initialTrackIds: string[] = [], switchToNew = true) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = Date.now();
      const newPlaylist: Playlist = {
        id: `pl-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed,
        trackIds: Array.from(new Set(initialTrackIds)),
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => [...prev, newPlaylist]);
      if (switchToNew) {
        setActivePlaylistId(newPlaylist.id);
      }
      triggerSavedNotice(newPlaylist.id);
    },
    [triggerSavedNotice]
  );

  const handleRenamePlaylist = useCallback(
    (playlistId: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      setPlaylists((prev) =>
        prev.map((pl) =>
          pl.id === playlistId ? { ...pl, name: trimmed, updatedAt: Date.now() } : pl
        )
      );
      triggerSavedNotice(playlistId);
    },
    [triggerSavedNotice]
  );

  const handleSavePlaylist = useCallback(
    (playlistId: string) => {
      setPlaylists((prev) => {
        const next = prev.map((pl) =>
          pl.id === playlistId ? { ...pl, updatedAt: Date.now() } : pl
        );
        try {
          localStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
      triggerSavedNotice(playlistId);
    },
    [triggerSavedNotice]
  );

  /**
   * A JSON file carries the library out of this browser: metadata, playlists
   * and preferences. The audio stays behind on purpose, so a restore is only
   * complete for tracks whose linked folder can hand them their file back.
   */
  const handleExportLibraryBackup = useCallback(async () => {
    // On Android the file is written by the native bridge, which takes as long
    // as the JSON is big; the button stays disabled until it is on disk.
    setLibraryBackupBusy(true);
    try {
      const backup = buildLibraryBackup({ tracks, playlists, settings: readBackupSettings() });
      const exported = await downloadLibraryBackup(backup);
      setLibraryBackupStatus(
        exported.ok
          ? { kind: 'exported', fileName: exported.fileName, location: exported.location }
          : { kind: 'exportFailed', reason: exported.reason }
      );
    } finally {
      setLibraryBackupBusy(false);
    }
  }, [playlists, tracks]);

  /**
   * Picking a file only plans the restore: applying it overwrites saved
   * preferences and may rename existing lists, so nothing is written until the
   * summary is confirmed in the settings panel.
   */
  const handleImportLibraryBackup = useCallback(
    async (file: File) => {
      setLibraryBackupBusy(true);
      try {
        const parsed = parseLibraryBackup(await file.text());
        if (!parsed.ok) {
          setPendingLibraryRestore(null);
          setLibraryBackupStatus({ kind: 'error' });
          return;
        }
        const plan = planLibraryRestore({ backup: parsed.backup, tracks, playlists });
        setPendingLibraryRestore({
          plan,
          summary: summarizeLibraryRestore({ plan, playlists }),
        });
        setLibraryBackupStatus({ kind: 'idle' });
      } finally {
        setLibraryBackupBusy(false);
      }
    },
    [playlists, tracks]
  );

  const handleConfirmLibraryRestore = useCallback(async () => {
    const pending = pendingLibraryRestore;
    if (!pending) return;
    const { plan } = pending;
    setPendingLibraryRestore(null);
    setLibraryBackupBusy(true);
    try {
      await handleRestoreLibraryBackup(plan);
      setPlaylists((prev) => applyPlaylistRestore(prev, plan));
      const settings = applyBackupSettings(plan.settings);
      setLibraryBackupStatus({
        kind: 'restored',
        tracks: plan.trackUpdates.length + plan.tracksToAdd.length,
        playlists: plan.playlistsToAdd.length + plan.playlistUpdates.length,
        skipped: plan.skippedTracks,
        settings,
      });
    } finally {
      setLibraryBackupBusy(false);
    }
  }, [handleRestoreLibraryBackup, pendingLibraryRestore]);

  const handleCancelLibraryRestore = useCallback(() => {
    setPendingLibraryRestore(null);
    setLibraryBackupStatus({ kind: 'idle' });
  }, []);

  const handleDeletePlaylist = useCallback((playlistId: string) => {
    setPlaylists((prev) => prev.filter((pl) => pl.id !== playlistId));
    setActivePlaylistId((prev) => (prev === playlistId ? 'all' : prev));
  }, []);

  const handleToggleTrackInPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const exists = pl.trackIds.includes(trackId);
        return {
          ...pl,
          trackIds: exists
            ? pl.trackIds.filter((id) => id !== trackId)
            : [...pl.trackIds, trackId],
          updatedAt: Date.now(),
        };
      })
    );
  }, []);

  const handleDockSelectTab = (tab: ActiveTab) => {
    setIsQueueOpen(false);
    setActiveTab(tab);
  };

  // The queue and the settings sheet never stack: a key press opens the panel
  // it names and closes the other one, so the new panel is not hidden behind
  // the one that was already open.
  const handleOpenSettings = () => {
    setIsQueueOpen(false);
    setIsSettingsOpen(true);
  };

  const handleOpenQueue = () => {
    setIsSettingsOpen(false);
    setIsQueueOpen(true);
  };

  // With two panes the player never steps aside: 'player' means "no panel was
  // picked yet", and the tracks list is what waits in the right pane.
  const paneTab: ActiveTab = activeTab === 'player' ? 'library' : activeTab;
  // Two panes show both columns; one pane shows only what the dock picked.
  const showDeck = activeTab === 'player' || twoPane;
  const showPane = activeTab !== 'player' || twoPane;

  // A long press on a cover asks for the record, not the song: both consoles
  // open the library narrowed to that album, and the playlist steps aside so
  // the record is not hidden inside another container.
  const handleOpenAlbum = (album: AlbumFocus) => {
    setAlbumFocus(album);
    setActivePlaylistId('all');
    handleDockSelectTab('library');
  };

  const handleSaveLyricsAppUrl = (url: string) => {
    saveLyricsAppUrl(url);
    setLyricsAppUrl(url.trim());
  };

  // Held-down Lyrics: when the console has no lyrics for this track, the track
  // leaves for the app the user configured instead.
  const handleOpenLyricsApp = () => {
    if (!lyricsAppUrl) return;
    openLyricsApp(lyricsAppUrl, { artist: currentTrack.artist, title: currentTrack.title });
  };

  const getSpectrum = useCallback(() => {
    return engineRef.current ? engineRef.current.getSpectrumData() : EMPTY_ANALYSER_FRAME;
  }, []);

  const getWaveform = useCallback(() => {
    return engineRef.current ? engineRef.current.getWaveformData() : EMPTY_ANALYSER_FRAME;
  }, []);

  // The analyser taps after the auto-gain node, so only the loudness correction
  // the audio path did not already apply belongs on the dock's drawing.
  const spectrumGain = useMemo(
    () =>
      spectrumNormalizationGain({
        loudnessLufs: currentTrack.loudnessLufs,
        peakDb: currentTrack.peakDb,
        appliedTrimDb: autoGain ? autoGainTrimDb : 0,
      }),
    [autoGain, autoGainTrimDb, currentTrack.loudnessLufs, currentTrack.peakDb]
  );

  const settingsPanel = (
    <SuspensePanel component={SettingsModal}
      isOpen={isSettingsOpen}
      onClose={() => setIsSettingsOpen(false)}
      theme={theme}
      onSetTheme={setTheme}
      waveStyle={waveStyle}
      onSetWaveStyle={setWaveStyle}
      transportScale={transportScale}
      onSetTransportScale={setTransportScale}
      transportFrame={transportFrame}
      onSetTransportFrame={setTransportFrame}
      hapticFeedback={hapticFeedback}
      onToggleHapticFeedback={handleToggleHapticFeedback}
      statusBarVisible={statusBarVisible}
      onToggleStatusBar={handleToggleStatusBar}
      statusBarOptionAvailable={statusBarOptionAvailable}
      oledDepthMode={oledDepthMode}
      onToggleOledDepthMode={handleToggleOledDepthMode}
      gainMode={gainMode}
      onSelectGainMode={handleSelectGainMode}
      pureDirect={pureDirect}
      analogWarmth={analogWarmth}
      onSelectDspProfile={handleSelectDspProfile}
      autoGain={autoGain}
      autoGainTrimDb={autoGainTrimDb}
      perceivedLufs={perceivedLufs}
      onToggleAutoGain={handleToggleAutoGain}
      crossfadeDuration={crossfadeDuration}
      onChangeCrossfadeDuration={handleChangeCrossfadeDuration}
      sleepTimer={sleepTimer}
      sleepTimerRemainingMs={sleepTimerRemainingMs}
      onSelectSleepTimer={handleSelectSleepTimer}
      outputSupported={outputSelectionSupported}
      outputDevices={outputDevices}
      outputDeviceId={outputDeviceId}
      onSelectOutputDevice={(deviceId) => void handleSelectOutputDevice(deviceId)}
      onRefreshOutputDevices={() => void refreshOutputDevices()}
      outputError={outputDeviceError}
      buds={buds}
      libraryFolders={libraryFolders}
      localTracksCount={tracks.filter((trk) => trk.sourceType === 'file').length}
      isScanningLibrary={isScanningLibrary}
      safScanProgress={safScanProgress}
      includeSubfolders={includeSubfolders}
      onToggleIncludeSubfolders={handleToggleIncludeSubfolders}
      autoScanFolders={autoScanFolders}
      onToggleAutoScanFolders={handleToggleAutoScanFolders}
      autoFetchMetadata={autoFetchMetadata}
      onToggleAutoFetchMetadata={handleToggleAutoFetchMetadata}
      onAddLibraryFolder={() => void handleAddLibraryFolder()}
      onRescanFolder={(folderId) => void handleRescanFolder(folderId)}
      onScanAllFolders={() => void handleScanAllFolders()}
      onBackfillTrackNumbers={() => void handleBackfillTrackNumbers()}
      trackNumberBackfillProgress={trackNumberBackfillProgress}
      trackNumberBackfillSummary={trackNumberBackfillSummary}
      isBackfillingTrackNumbers={isBackfillingTrackNumbers}
      libraryHealth={libraryHealth}
      onRefreshLibraryHealth={() => void refreshLibraryHealth()}
      pendingSourceCount={pendingSourceCount}
      libraryPermissionPending={libraryPermissionPending}
      onRelinkSources={() => relinkSourcesRef.current?.()}
      bulkRefreshPendingCount={bulkRefreshPendingCount}
      onAcceptBulkRefresh={() => void handleAcceptBulkRefresh()}
      onDismissBulkRefresh={handleDismissBulkRefresh}
      missingTrackCount={missingTrackCount}
      missingCoversCount={missingCoverCount}
      missingLyricsCount={missingLyricsCount}
      isBatchDownloadingCovers={isBatchDownloadingCovers}
      isBatchDownloadingLyrics={isBatchDownloadingLyrics}
      onRemoveMissingTracks={handleRemoveMissingTracks}
      onDownloadAllMissingCovers={() => void handleDownloadAllMissingCovers()}
      onDownloadAllMissingLyrics={() => void handleDownloadAllMissingLyrics()}
      onRemoveLibraryFolder={(folderId, options) =>
        void handleRemoveLibraryFolder(folderId, options)
      }
      onTriggerImportFiles={() => fileInputRef.current?.click()}
      onExportLibraryBackup={() => void handleExportLibraryBackup()}
      onImportLibraryBackup={(file) => void handleImportLibraryBackup(file)}
      libraryBackupStatus={libraryBackupStatus}
      libraryBackupBusy={libraryBackupBusy}
      pendingLibraryRestore={pendingLibraryRestore?.summary ?? null}
      onConfirmLibraryRestore={() => void handleConfirmLibraryRestore()}
      onCancelLibraryRestore={handleCancelLibraryRestore}
      autoCheckEnabled={autoUpdateCheck}
      onToggleAutoCheck={handleToggleAutoUpdateCheck}
      updateFeedUrl={updateFeedUrl}
      onSaveUpdateFeedUrl={handleSaveUpdateFeedUrl}
      lyricsAppUrl={lyricsAppUrl}
      onSaveLyricsAppUrl={handleSaveLyricsAppUrl}
      updateStatus={updateStatus}
      updateResult={updateResult}
      onCheckUpdatesNow={() => void runUpdateCheck()}
      paneMode={twoPane}
    />
  );
  const queuePanel = (
    <QueuePanel
      isOpen={isQueueOpen}
      onClose={() => setIsQueueOpen(false)}
      queue={playbackQueue}
      currentTrackId={currentTrackId}
      isPlaying={isPlaying}
      onSelectTrack={(trackId) => playTrackById(trackId, 0, isPlaying)}
      onMove={handleQueueMove}
      onRemove={handleQueueRemove}
      sleepTimer={sleepTimer}
      sleepTimerStartedAt={sleepTimerStartedAt}
      paneMode={twoPane}
    />
  );

  return (
    <DeepOledProvider value={deepOledContextValue}>
      <MotionConfig reducedMotion={deepOled.active ? 'always' : 'user'}>
        <div
          className={`app-root min-h-[var(--app-vh)] bg-[#DDE1E8] dark:bg-[#0B0C0F] text-[#111317] dark:text-[#F3F4F6] flex flex-col transition-colors duration-200 ${
            deepOled.active ? 'deep-oled-active' : ''
          }`}
          style={statusBarInset > 0 ? { paddingTop: statusBarInset } : undefined}
        >
          {/* Hidden Global Audio & LRC File Input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.lrc"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void handleFilesSelected(e.target.files);
                e.target.value = '';
              }
            }}
          />

          {/* Hidden Folder Input Fallback (Android/iFrame Directory Import) */}
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void handleFolderInputSelected(e.target.files);
                e.target.value = '';
              }
            }}
          />

          {/* Main Responsive Workspace */}
          <main className="app-main flex-1 w-full mx-auto flex flex-col items-stretch justify-center">
            {/* LEFT COLUMN: Sculpted Android Hi-Fi Hardware Chassis */}
            <section
              aria-label={t.app.playerAria}
              className="w-full flex flex-col items-center justify-center"
            >
              {/* Aluminum / Titanium Android Device Outer Frame */}
              <div className="app-chassis w-full bg-gradient-to-b from-[#FFFFFF] via-[#E4E7ED] to-[#C8CED8] dark:from-[#2F3440] dark:via-[#1E2128] dark:to-[#111318] p-0 shadow-[0_36px_75px_rgba(17,19,23,0.32),0_12px_26px_rgba(17,19,23,0.18),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_36px_80px_rgba(0,0,0,0.78),0_12px_28px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.14)] border border-white/80 dark:border-white/10 relative transition-colors duration-200">
                {/* Inner Screen Container */}
                {/* Inner Screen Container. Mobile keeps a minimum (the screen
                    is at least the window, never smaller) and a plain-vh
                    ceiling so a calc that fails to compute cannot hand the
                    document the library list's 1.31M px. Between the floor and
                    the ceiling the deck gets whatever it needs: the OLED stage
                    is the row that gives it back, so nothing is clipped. */}
                <div className="app-screen w-full min-h-[calc(var(--app-vh,100vh)-2px-var(--app-inset-top,0px)-var(--app-inset-bottom,0px))] max-h-[calc(var(--app-vh,100vh)-2px-var(--app-inset-bottom,0px))] overflow-hidden bg-[#F2F3F5] dark:bg-[#191B22] flex flex-col justify-between shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)] transition-colors duration-200">
                  {/* Single Mounted Player Deck (always visible on lg+, toggled on mobile) */}
                  <div
                    className={
                      showDeck ? 'app-player flex flex-1 flex-col min-h-0' : 'hidden'
                    }
                  >
                    <CyberOledScreen
                      track={currentTrack}
                      queueTracks={playbackQueue}
                      libraryTracks={tracks}
                      isPlaying={isPlaying}
                      currentTime={currentTime}
                      duration={duration}
                      gainMode={gainMode}
                      pureDirect={pureDirect}
                      analogWarmth={analogWarmth}
                      autoGain={autoGain}
                      autoGainTrimDb={autoGainTrimDb}
                      actualSampleRate={sampleRate}
                      requestedSampleRate={requestedSampleRate}
                      outputLabel={outputDeviceLabel}
                      rateChangePending={engineRef.current?.hasPendingRateChange() ?? false}
                      showLyrics={showLyrics}
                      lyricsLoading={lyricsLoadingIds.has(currentTrack.id)}
                      lyricsError={lyricsErrors[currentTrack.id] ?? null}
                      coverLoading={downloadingCoverIds.has(currentTrack.id)}
                      coverError={coverErrors[currentTrack.id] ?? null}
                      onSeek={handleSeek}
                      onToggleLyrics={handleToggleLyrics}
                      onDownloadCover={() => handleDownloadTrackCover(currentTrack.id)}
                      onReplaceCover={() => handleReplaceTrackCover(currentTrack.id)}
                      budsBattery={buds.battery}
                      onSearchLyrics={(artist, title) =>
                        void fetchLyricsForTrack(currentTrack, artist, title)
                      }
                      onOpenLyricsApp={lyricsAppUrl ? handleOpenLyricsApp : undefined}
                      onSelectTrack={(id) => playTrackById(id, 0, isPlaying)}
                      onStepTrack={handleStepTrack}
                      onOpenAlbum={handleOpenAlbum}
                    />
                    <HardwareDeck
                      track={currentTrack}
                      engineSampleRate={sampleRate}
                      requestedSampleRate={requestedSampleRate}
                      isPlaying={isPlaying}
                      getSpectrumData={getSpectrum}
                      getWaveformData={getWaveform}
                      waveStyle={waveStyle}
                      transportScale={transportScale}
                      transportFrame={transportFrame}
                      spectrumGain={spectrumGain}
                      currentTime={currentTime}
                      duration={duration}
                      onSeek={handleSeek}
                      volume={volume}
                      gainMode={gainMode}
                      pureDirect={pureDirect}
                      analogWarmth={analogWarmth}
                      autoGain={autoGain}
                      autoGainTrimDb={autoGainTrimDb}
                      shuffle={shuffle}
                      repeat={repeat}
                      activeTab={activeTab}
                      isDark={isDark}
                      showLyrics={showLyrics}
                      isFavorite={favoriteIds.includes(currentTrack.id)}
                      buds={buds}
                      onToggleFavorite={() => handleToggleFavorite(currentTrack.id)}
                      sleepTimer={sleepTimer}
                      sleepTimerStartedAt={sleepTimerStartedAt}
                      hapticEnabled={hapticFeedback}
                      updateAvailable={updateStatus === 'available'}
                      onTogglePlay={handleTogglePlay}
                      onPrev={handlePrev}
                      onNext={handleNext}
                      onVolumeChange={handleVolumeChange}
                      onCycleGainMode={handleCycleGainMode}
                      onToggleBiometricMode={handleToggleBiometricMode}
                      onToggleAutoGain={handleToggleAutoGain}
                      onToggleShuffle={() => setShuffle((s) => !s)}
                      onCycleRepeat={() =>
                        setRepeat((r) => (r === 'all' ? 'one' : r === 'one' ? 'off' : 'all'))
                      }
                      onSelectTab={handleDockSelectTab}
                      onToggleDark={() => toggleStudioTheme()}
                      onToggleLyrics={handleToggleLyrics}
                      onOpenLyricsApp={lyricsAppUrl ? handleOpenLyricsApp : undefined}
                      onOpenSettings={handleOpenSettings}
                      onOpenQueue={handleOpenQueue}
                    />
                  </div>

                  {/* Mobile Sub-Views (Library / EQ / Spectrum) inside Android Shell */}
                  {showPane && (
                    <div
                      dir={dir}
                      className="app-pane relative flex flex-col h-[calc(var(--app-vh,100vh)-2px-var(--app-inset-top,0px)-var(--app-inset-bottom,0px))] max-h-[calc(var(--app-vh,100vh)-2px-var(--app-inset-bottom,0px))] overflow-hidden bg-[#F2F3F5] dark:bg-[#191B22] transition-colors duration-200"
                    >
                      {/* Compact OLED Mini-Header for Mobile Sub-views. The
                          library draws its own bar with this same track and
                          transport inside, so the rows below it get the room. */}
                      {paneTab !== 'library' && (
                      <div className="app-pane-header bg-[#090A0C] text-white px-4 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-display text-base font-bold uppercase">
                            <AutoScrollText text={currentTrack.title} className="w-full" />
                          </div>
                          <div className="font-mono text-[10px] text-[var(--signal)] flex items-center gap-1 min-w-0">
                            <AutoScrollText
                              text={`${currentTrack.artist} · ${currentTrack.album}`}
                              truncate
                              className="min-w-0 flex-1"
                            />
                            <span aria-hidden="true" className="shrink-0">
                              ·
                            </span>
                            <span className="shrink-0">{currentTrack.format}</span>
                          </div>
                          {/* These sub-views hide the deck, so the armed timer
                              rides under the track instead: its own row, since
                              the transport cluster has no width to spare at
                              320px. */}
                          {sleepTimer !== 'off' && sleepTimerStartedAt !== null && (
                            <div className="mt-1.5">
                              <SleepTimerBadge
                                choice={sleepTimer}
                                startedAt={sleepTimerStartedAt}
                              />
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={handlePrev}
                            aria-label={t.deck.prev}
                            className="haptic-btn w-9 h-9 rounded-full bg-[#1C1E22] text-[var(--signal)] flex items-center justify-center cursor-pointer"
                          >
                            <SkipBack className="w-3.5 h-3.5 fill-current relative z-10" />
                          </button>
                          <button
                            type="button"
                            onClick={handleTogglePlay}
                            aria-label={isPlaying ? t.deck.pause : t.deck.play}
                            className="haptic-btn w-10 h-10 rounded-full bg-[var(--signal)] hover:bg-[var(--signal)]/85 text-[var(--signal-ink)] flex items-center justify-center cursor-pointer"
                          >
                            {isPlaying ? (
                              <Pause className="w-4 h-4 relative z-10" />
                            ) : (
                              <Play className="w-4 h-4 ml-0.5 relative z-10" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={handleNext}
                            aria-label={t.deck.next}
                            className="haptic-btn w-9 h-9 rounded-full bg-[#1C1E22] text-[var(--signal)] flex items-center justify-center cursor-pointer"
                          >
                            <SkipForward className="w-3.5 h-3.5 fill-current relative z-10" />
                          </button>
                        </div>
                      </div>
                      )}

                      {/* min-h-0 lets this scroller give height back instead of
                          holding its content's own 1.31M px minimum. */}
                      <div className="flex-1 min-h-0 p-4 overflow-y-auto">
                        <AnimatePresence mode="wait" initial={false}>
                          <motion.div
                            key={paneTab}
                            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                            // The library owns its own scroller (the search has to
                            // stay put), so it needs the sub-view's whole height;
                            // the other panels still grow and scroll with it.
                            className={
                              'h-full min-h-0'
                            }
                          >
                            {paneTab === 'library' && (
                              <SuspensePanel component={LibraryPanel}
                                tracks={tracks}
                                playlists={playlists}
                                activePlaylistId={activePlaylistId}
                                savedPlaylistId={savedPlaylistId}
                                favoriteIds={favoriteIds}
                                recentHistory={recentHistory}
                                currentTrackId={currentTrack.id}
                                isPlaying={isPlaying}
                                downloadingCoverIds={downloadingCoverIds}
                                coverErrors={coverErrors}
                                onSelectTrack={(id) => playTrackById(id, 0, isPlaying)}
                                topBar={
                                  <div className="flex items-center justify-between gap-2 min-w-0">
                                    <div className="min-w-0 flex-1">
                                      <div className="font-display text-[13px] font-bold uppercase truncate">
                                        {currentTrack.title}
                                      </div>
                                      <div className="font-mono text-[10px] text-[var(--signal)] truncate">
                                        {currentTrack.artist} · {currentTrack.album} ·{' '}
                                        {currentTrack.format}
                                      </div>
                                      {sleepTimer !== 'off' && sleepTimerStartedAt !== null && (
                                        <div className="mt-1">
                                          <SleepTimerBadge
                                            choice={sleepTimer}
                                            startedAt={sleepTimerStartedAt}
                                          />
                                        </div>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={handlePrev}
                                        aria-label={t.deck.prev}
                                        className="haptic-btn w-8 h-8 rounded-full bg-[#1C1E22] text-[var(--signal)] flex items-center justify-center cursor-pointer"
                                      >
                                        <SkipBack className="w-3.5 h-3.5 fill-current relative z-10" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleTogglePlay}
                                        aria-label={isPlaying ? t.deck.pause : t.deck.play}
                                        className="haptic-btn w-9 h-9 rounded-full bg-[var(--signal)] hover:bg-[var(--signal)]/85 text-[var(--signal-ink)] flex items-center justify-center cursor-pointer"
                                      >
                                        {isPlaying ? (
                                          <Pause className="w-4 h-4 relative z-10" />
                                        ) : (
                                          <Play className="w-4 h-4 ml-0.5 relative z-10" />
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleNext}
                                        aria-label={t.deck.next}
                                        className="haptic-btn w-8 h-8 rounded-full bg-[#1C1E22] text-[var(--signal)] flex items-center justify-center cursor-pointer"
                                      >
                                        <SkipForward className="w-3.5 h-3.5 fill-current relative z-10" />
                                      </button>
                                    </div>
                                  </div>
                                }
                                onSelectRecentTrack={(id, resumeAt) =>
                                  playTrackById(id, resumeAt, isPlaying)
                                }
                                onClearRecentHistory={handleClearRecentHistory}
                                onSelectPlaylist={setActivePlaylistId}
                                onCreatePlaylist={handleCreatePlaylist}
                                onRenamePlaylist={handleRenamePlaylist}
                                onSavePlaylist={handleSavePlaylist}
                                onDeletePlaylist={handleDeletePlaylist}
                                onToggleTrackInPlaylist={handleToggleTrackInPlaylist}
                                onFilesSelected={handleFilesSelected}
                                onAddLibraryFolder={() => void handleAddLibraryFolder()}
                                onRemoveTrack={handleRemoveTrack}
                                onDownloadTrackCover={handleDownloadTrackCover}
                                onReplaceTrackCover={handleReplaceTrackCover}
                                onRestoreFileCover={handleRestoreFileCover}
                                onUndoCoverChange={handleUndoCoverChange}
                                onAlbumCoverLayout={prepareAlbumCoverLayout}
                                onOpenTrackLyrics={handleOpenTrackLyrics}
                                onRevealCovers={revealLocalCovers}
                                onPlayNext={handlePlayNext}
                                onAddToQueue={handleAddToQueue}
                                onAddTracksToQueue={handleAddTracksToQueue}
                                onShuffleGroup={(trackId) => {
                                  setShuffle(true);
                                  playTrackById(trackId, 0, isPlaying);
                                }}
                                importProgress={importProgress}
                                onCancelImport={handleCancelImport}
                                albumFocus={albumFocus}
                                onClearAlbumFocus={() => setAlbumFocus(null)}
                              />
                            )}
                            {paneTab === 'eq' && (
                              <SuspensePanel component={EqPanel}
                                eqGains={eqGains}
                                activePresetId={activePresetId}
                                pureDirect={pureDirect}
                                analogWarmth={analogWarmth}
                                autoGain={autoGain}
                                autoGainTrimDb={autoGainTrimDb}
                                perceivedLufs={perceivedLufs}
                                crossfadeDuration={crossfadeDuration}
                                onChangeBand={handleChangeEqBand}
                                onSelectPreset={handleSelectEqPreset}
                                onTogglePureDirect={handleTogglePureDirect}
                                onToggleAnalogWarmth={handleToggleAnalogWarmth}
                                onToggleAutoGain={handleToggleAutoGain}
                                onChangeCrossfadeDuration={handleChangeCrossfadeDuration}
                                onReset={handleResetEq}
                              />
                            )}
                            {paneTab === 'spectrum' && (
                              <SuspensePanel component={SpectrumConsole}
                                track={currentTrack}
                                isPlaying={isPlaying}
                                gainMode={gainMode}
                                pureDirect={pureDirect}
                                analogWarmth={analogWarmth}
                                autoGain={autoGain}
                                autoGainTrimDb={autoGainTrimDb}
                                perceivedLufs={perceivedLufs}
                                actualSampleRate={sampleRate}
                                getSpectrumData={getSpectrum}
                                getWaveformData={getWaveform}
                                onToggleAutoGain={handleToggleAutoGain}
                              />
                            )}
                          </motion.div>
                        </AnimatePresence>
                      </div>

                      {/* Mobile Persistent Bottom Dock */}
                      <div className="px-3.5 py-2.5 bg-[#F2F3F5] dark:bg-[#191B22] border-t border-black/10 dark:border-white/10 flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDockSelectTab('player')}
                          className="px-3 py-2 rounded-xl bg-[#090A0C] dark:bg-[#272B35] text-white text-xs font-semibold min-h-[40px] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {t.app.deck}
                        </button>
                        <div className="flex items-center gap-1.5 min-w-0">
                          {(['library', 'eq', 'spectrum'] as const).map((tab) => {
                            const isTabActive = paneTab === tab;
                            return (
                              <div key={tab} className="relative">
                                <AmbientGlow
                                  active={isTabActive}
                                  pulse={isTabActive && isPlaying}
                                  intensity="subtle"
                                  className="rounded-xl"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleDockSelectTab(tab)}
                                  className={`relative z-10 px-2.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] whitespace-nowrap transition-colors cursor-pointer ${
                                    isTabActive
                                      ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                                      : 'bg-white dark:bg-[#23262F] text-neutral-700 dark:text-neutral-300'
                                  }`}
                                >
                                  {tab === 'library'
                                    ? t.app.tracksShort
                                    : tab === 'eq'
                                      ? t.app.eqShort
                                      : t.app.dacShort}
                                </button>
                              </div>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => toggleStudioTheme()}
                            aria-label={isDark ? t.app.toLight : t.app.toDark}
                            className="w-10 h-10 rounded-xl bg-[#1C1E22] dark:bg-[#2A2E38] text-white flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            {isDark ? (
                              <Sun className="w-4 h-4 text-[var(--signal)]" />
                            ) : (
                              <Moon className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                      {twoPane && (
                        <>
                          {queuePanel}
                          {settingsPanel}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>

          </main>

          {!twoPane && settingsPanel}
        </div>
        {!twoPane && queuePanel}
      </MotionConfig>
    </DeepOledProvider>
  );
}

/**
 * The two-pane split is the stylesheet's: `--two-pane` is 1 only inside the
 * media query that lays the row out, so reading it back cannot disagree with
 * the layout the CSS just produced.
 */
function readsTwoPane(): boolean {
  return getComputedStyle(document.documentElement).getPropertyValue('--two-pane').trim() === '1';
}

/**
 * A non-finite or negative inset would be written as `NaNpx`/`undefinedpx`, and
 * an invalid custom property makes every `calc()` that subtracts it fall back to
 * `auto`. The mobile shell then grows to the library list's 1.3M px and the tab
 * bar leaves the viewport. Anything that is not a real length becomes 0.
 */
function normalizedInset(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export default function App() {
  return (
    <LanguageProvider>
      <MonolithApp />
    </LanguageProvider>
  );
}
