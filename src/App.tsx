import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react';
import {
  FolderPlus,
  Loader2,
  Moon,
  Pause,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  Sun,
} from 'lucide-react';
import { HiFiAudioEngine } from './audio/hifiEngine';
import { AmbientGlow } from './components/AmbientGlow';
import { AutoScrollText } from './components/AutoScrollText';
import { CyberOledScreen } from './components/CyberOledScreen';
import { HardwareDeck } from './components/HardwareDeck';
import { DEFAULT_UPDATE_FEED_URL } from './config/appInfo';
import { DeepOledPreference, DeepOledProvider } from './context/DeepOledContext';
import { LanguageProvider, useI18n } from './context/LanguageContext';
import { DEFAULT_TRACKS } from './data/tracks';
import { useDeepOledMode } from './hooks/useDeepOledMode';
import { useEqSettings } from './hooks/useEqSettings';
import { useMediaSession } from './hooks/useMediaSession';
import {
  collectFilesFromDirectoryHandle,
  computeFileSignature,
  ensureDirectoryReadPermission,
  extractRootFolderName,
  isAudioFile,
  isLrcFile,
  normalizeRelativePath,
  pickDirectoryHandle,
} from './services/libraryFolderScanner';
import {
  deleteLibraryFolder,
  deleteLocalTrack,
  LibraryFolderRecord,
  loadAllLocalTracks,
  loadLibraryFolders,
  saveLibraryFolder,
  saveLocalTrack,
  updateLocalTrackMetadata,
} from './services/localLibraryDb';
import { rehydrateLocalTrackSources } from './services/libraryRehydrator';
import {
  getCachedCover,
  getCachedLyrics,
  isGenericAlbum,
  saveCachedCover,
  saveCachedLyrics,
  searchOnlineCoverArt,
  searchOnlineLyrics,
} from './services/mediaLookup';
import {
  checkForAppUpdates,
  UpdateCheckResult,
  UpdateStatus,
} from './services/updateChecker';
import { ActiveTab, GainMode, Playlist, RecentPlaybackEntry, RepeatMode, Track } from './types/audio';
import {
  extractAudioMetadata,
  parseFilenameArtistTitle,
  stripLrcTimestamps,
} from './utils/audioMetadata';
import {
  computeAutoGainTrimDb,
  measureAudioFileLoudness,
  TARGET_LUFS,
} from './utils/loudnessAnalyzer';
import { isNativeShell, requestPersistentStorage } from './utils/platform';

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
      <Loader2 className="w-5 h-5 text-[#FF4D00] animate-spin" aria-hidden="true" />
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
const CURRENT_TRACK_STORAGE_KEY = 'monolith-current-track-v1';
const AUTOGAIN_STORAGE_KEY = 'monolith-autogain-v1';
const CROSSFADE_STORAGE_KEY = 'monolith-crossfade-v1';
const DEEP_OLED_STORAGE_KEY = 'monolith-deep-oled-v1';
const AUTO_UPDATE_STORAGE_KEY = 'monolith-auto-update-v1';
const UPDATE_FEED_STORAGE_KEY = 'monolith-update-feed-v1';
const LIB_SUBFOLDERS_STORAGE_KEY = 'monolith-lib-subfolders-v1';
const LIB_AUTOSCAN_STORAGE_KEY = 'monolith-lib-autoscan-v1';
const LIB_AUTOMETADATA_STORAGE_KEY = 'monolith-lib-autometadata-v1';
const HAPTIC_FEEDBACK_STORAGE_KEY = 'monolith-haptic-feedback-v1';
const DOCK_FLOATING_STORAGE_KEY = 'monolith-dock-floating-v1';
const OLED_DEPTH_STORAGE_KEY = 'monolith-oled-depth-v1';
const MAX_RECENT_PLAYBACK = 10;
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

function loadInitialDeepOledPreference(): DeepOledPreference {
  try {
    const saved = localStorage.getItem(DEEP_OLED_STORAGE_KEY);
    if (saved === 'auto' || saved === 'on' || saved === 'off') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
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
  const now = Date.now();
  return [
    { trackId: 'trk-01', playedAt: now - 4 * 60 * 1000, resumeAt: 72, playlistId: 'pl-referencia' },
    { trackId: 'trk-03', playedAt: now - 28 * 60 * 1000, resumeAt: 46, playlistId: 'pl-referencia' },
    { trackId: 'trk-02', playedAt: now - 2 * 60 * 60 * 1000, resumeAt: 0, playlistId: 'all' },
  ];
}

function detectAudioFormat(filename: string): string {
  const ext = filename.split('.').pop()?.toUpperCase();
  if (!ext) return 'PCM';
  // .m4a holds AAC or ALAC and the extension cannot tell them apart, so report
  // the container instead of claiming a lossless codec that may not be used.
  if (['FLAC', 'WAV', 'MP3', 'AAC', 'M4A', 'OGG', 'OPUS'].includes(ext)) {
    return ext;
  }
  return 'AUDIO';
}

function normalizeFileStem(filename: string): string {
  return filename
    .replace(/\.[^/.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function MonolithApp() {
  const shouldReduceMotion = useReducedMotion();
  const { dir, t } = useI18n();
  const engineRef = useRef<HiFiAudioEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const pendingLinkFolderIdRef = useRef<string | null>(null);
  const knownFileSignaturesRef = useRef<Set<string>>(new Set());
  const scanDirectoryHandleRef = useRef<
    ((folder: LibraryFolderRecord, requestPermissionIfPrompt: boolean) => Promise<boolean>) | null
  >(null);

  const [tracks, setTracks] = useState<Track[]>(DEFAULT_TRACKS);
  const tracksRef = useRef<Track[]>(tracks);
  tracksRef.current = tracks;
  // Set once the scanner exists: used to ask for folder access when a track has
  // lost its source file after a reload.
  const relinkSourcesRef = useRef<(() => void) | null>(null);
  const [currentTrackId, setCurrentTrackId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CURRENT_TRACK_STORAGE_KEY);
      if (saved && DEFAULT_TRACKS.some((trk) => trk.id === saved)) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_TRACKS[0].id;
  });
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const isPlayingRef = useRef<boolean>(false);
  isPlayingRef.current = isPlaying;
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(CURRENT_TRACK_STORAGE_KEY);
      const found = saved ? DEFAULT_TRACKS.find((trk) => trk.id === saved) : undefined;
      if (found) return found.duration;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_TRACKS[0].duration;
  });

  const [volume, setVolume] = useState<number>(0.75);
  const lastNonZeroVolumeRef = useRef<number>(0.75);
  const [gainMode, setGainMode] = useState<GainMode>('HIGH');
  // Stable identity so the EQ hook keeps its callbacks between renders.
  const getEngineInstance = useCallback(() => engineRef.current, []);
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
  const [autoGain, setAutoGain] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTOGAIN_STORAGE_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });
  const [autoGainTrimDb, setAutoGainTrimDb] = useState<number>(() =>
    computeAutoGainTrimDb(DEFAULT_TRACKS[0].loudnessLufs, DEFAULT_TRACKS[0].peakDb)
  );
  const [perceivedLufs, setPerceivedLufs] = useState<number>(
    DEFAULT_TRACKS[0].loudnessLufs ?? TARGET_LUFS
  );
  const [crossfadeDuration, setCrossfadeDuration] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(CROSSFADE_STORAGE_KEY);
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 10) {
          return Math.round(parsed * 2) / 2;
        }
      }
    } catch {
      // ignore storage errors
    }
    return 2;
  });

  const [shuffle, setShuffle] = useState<boolean>(false);
  const [repeat, setRepeat] = useState<RepeatMode>('all');
  const [activeTab, setActiveTab] = useState<ActiveTab>('player');
  const [desktopConsoleTab, setDesktopConsoleTab] = useState<
    'library' | 'eq' | 'spectrum' | 'lyrics'
  >('library');
  const [sampleRate, setSampleRate] = useState<number>(48000);
  const [showLyrics, setShowLyrics] = useState<boolean>(false);
  const [downloadingCoverIds, setDownloadingCoverIds] = useState<Set<string>>(() => new Set());
  const [isBatchDownloadingCovers, setIsBatchDownloadingCovers] = useState<boolean>(false);
  const [coverErrors, setCoverErrors] = useState<Record<string, string>>({});
  const [lyricsLoadingIds, setLyricsLoadingIds] = useState<Set<string>>(() => new Set());
  const [lyricsErrors, setLyricsErrors] = useState<Record<string, string>>({});
  const autoSearchedLyricsIdsRef = useRef<Set<string>>(new Set());
  const initialPlaylistsRef = useRef<Playlist[] | null>(null);
  if (!initialPlaylistsRef.current) {
    initialPlaylistsRef.current = loadInitialPlaylists();
  }
  const [playlists, setPlaylists] = useState<Playlist[]>(() => initialPlaylistsRef.current ?? []);
  const [activePlaylistId, setActivePlaylistId] = useState<string>(() =>
    loadInitialActivePlaylistId(initialPlaylistsRef.current ?? [])
  );
  const [recentHistory, setRecentHistory] = useState<RecentPlaybackEntry[]>(() =>
    loadInitialRecentPlayback()
  );
  const [savedPlaylistId, setSavedPlaylistId] = useState<string | null>(null);
  const savedNoticeTimerRef = useRef<number | null>(null);
  const [deepOledPreference, setDeepOledPreference] = useState<DeepOledPreference>(() =>
    loadInitialDeepOledPreference()
  );
  const deepOled = useDeepOledMode(isPlaying, deepOledPreference);

  const handleSetDeepOledPreference = useCallback((pref: DeepOledPreference) => {
    setDeepOledPreference(pref);
    try {
      localStorage.setItem(DEEP_OLED_STORAGE_KEY, pref);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleCycleDeepOledPreference = useCallback(() => {
    setDeepOledPreference((prev) => {
      const next: DeepOledPreference =
        prev === 'auto' ? 'on' : prev === 'on' ? 'off' : 'auto';
      try {
        localStorage.setItem(DEEP_OLED_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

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
    engineRef.current?.setLowPowerMode(deepOled.active);
  }, [deepOled.active]);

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

  // Persist currentTrackId and hydrate local audio files from IndexedDB on startup
  useEffect(() => {
    try {
      localStorage.setItem(CURRENT_TRACK_STORAGE_KEY, currentTrackId);
    } catch {
      // ignore storage errors
    }
  }, [currentTrackId]);

  useEffect(() => {
    const folderInput = folderInputRef.current;
    if (folderInput) {
      folderInput.setAttribute('webkitdirectory', '');
      folderInput.setAttribute('directory', '');
    }
  }, []);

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

        try {
          const savedId = localStorage.getItem(CURRENT_TRACK_STORAGE_KEY);
          const matched = savedId ? restored.find((trk) => trk.id === savedId) : undefined;
          if (matched && !isPlayingRef.current) {
            setCurrentTrackId(matched.id);
            setDuration(matched.duration);
          }
        } catch {
          // ignore storage errors
        }
      }

      const savedFolders = await loadLibraryFolders();
      if (cancelled) return;
      setLibraryFolders(savedFolders);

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

      if (autoScanFoldersRef.current && savedFolders.some((f) => f.kind === 'handle' && f.handle)) {
        setIsScanningLibrary(true);
        try {
          for (const folder of savedFolders) {
            if (cancelled) break;
            if (folder.kind === 'handle' && folder.handle && scanDirectoryHandleRef.current) {
              await scanDirectoryHandleRef.current(folder, false);
            }
          }
        } finally {
          if (!cancelled) {
            setIsScanningLibrary(false);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('monolith-theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    } catch {
      // ignore storage errors
    }
    return false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem('monolith-theme', isDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  // Settings Menu & Automatic/Manual Update Checker state
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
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
  const [dockFloatingBevels, setDockFloatingBevels] = useState<boolean>(() =>
    loadInitialBooleanSetting(DOCK_FLOATING_STORAGE_KEY, false)
  );

  useEffect(() => {
    try {
      localStorage.setItem(DOCK_FLOATING_STORAGE_KEY, String(dockFloatingBevels));
    } catch {
      // ignore storage errors
    }
  }, [dockFloatingBevels]);

  const handleToggleDockFloatingBevels = useCallback(() => {
    setDockFloatingBevels((prev) => !prev);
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
  const [libraryFolders, setLibraryFolders] = useState<LibraryFolderRecord[]>([]);
  const libraryFoldersRef = useRef<LibraryFolderRecord[]>(libraryFolders);
  libraryFoldersRef.current = libraryFolders;
  const [isScanningLibrary, setIsScanningLibrary] = useState<boolean>(false);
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

  const handleToggleIncludeSubfolders = useCallback(() => {
    setIncludeSubfolders((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LIB_SUBFOLDERS_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleToggleAutoScanFolders = useCallback(() => {
    setAutoScanFolders((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LIB_AUTOSCAN_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleToggleAutoFetchMetadata = useCallback(() => {
    setAutoFetchMetadata((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LIB_AUTOMETADATA_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const [autoUpdateCheck, setAutoUpdateCheck] = useState<boolean>(() => {
    // Inside Capacitor/Electron the app is updated by the store or installer, so
    // polling a web manifest from the bundle would only waste a request.
    if (isNativeShell()) return false;
    try {
      const saved = localStorage.getItem(AUTO_UPDATE_STORAGE_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });
  const [updateFeedUrl, setUpdateFeedUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(UPDATE_FEED_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {
      // ignore storage errors
    }
    return DEFAULT_UPDATE_FEED_URL;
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
      try {
        const result = await checkForAppUpdates(overrideFeedUrl ?? updateFeedUrl);
        lastAutoCheckAtRef.current = result.checkedAt;
        setUpdateResult(result);
        setUpdateStatus(result.status);
      } finally {
        updateCheckInFlightRef.current = false;
      }
    },
    [updateFeedUrl]
  );

  const handleSaveUpdateFeedUrl = useCallback(
    (url: string) => {
      const trimmed = url.trim() || DEFAULT_UPDATE_FEED_URL;
      setUpdateFeedUrl(trimmed);
      try {
        localStorage.setItem(UPDATE_FEED_STORAGE_KEY, trimmed);
      } catch {
        // ignore storage errors
      }
      void runUpdateCheck(trimmed);
    },
    [runUpdateCheck]
  );

  useEffect(() => {
    if (!autoUpdateCheck) return;
    const timerId = window.setTimeout(() => {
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
    try {
      localStorage.setItem(AUTOGAIN_STORAGE_KEY, String(autoGain));
    } catch {
      // ignore storage errors
    }
  }, [autoGain]);

  useEffect(() => {
    try {
      localStorage.setItem(CROSSFADE_STORAGE_KEY, String(crossfadeDuration));
    } catch {
      // ignore storage errors
    }
    engineRef.current?.setCrossfadeDuration(crossfadeDuration);
  }, [crossfadeDuration]);

  const currentTrack = tracks.find((t) => t.id === currentTrackId) ?? tracks[0];

  // Local files whose folder permission expired: they need a rescan to play.
  const pendingSourceCount = useMemo(
    () => tracks.filter((t) => t.sourceType === 'file' && !t.objectUrl).length,
    [tracks]
  );

  useEffect(() => {
    const baseLufs = currentTrack.loudnessLufs ?? TARGET_LUFS;
    const baseTrim = autoGain
      ? computeAutoGainTrimDb(currentTrack.loudnessLufs, currentTrack.peakDb)
      : 0;
    setPerceivedLufs(baseLufs);
    setAutoGainTrimDb(baseTrim);
    engineRef.current?.syncTrackLoudness(currentTrack, true);
  }, [autoGain, currentTrack]);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) ?? null,
    [activePlaylistId, playlists]
  );

  const activeQueueTracks = useMemo(() => {
    if (!activePlaylist) return tracks;
    const byId = new Map(tracks.map((t) => [t.id, t]));
    return activePlaylist.trackIds
      .map((id) => byId.get(id))
      .filter((t): t is Track => Boolean(t));
  }, [activePlaylist, tracks]);

  const playbackQueue = useMemo(() => {
    if (
      activePlaylist &&
      activeQueueTracks.length > 0 &&
      activeQueueTracks.some((t) => t.id === currentTrack.id)
    ) {
      return activeQueueTracks;
    }
    return tracks;
  }, [activePlaylist, activeQueueTracks, currentTrack.id, tracks]);

  // Lazily create engine once
  const getEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = new HiFiAudioEngine();
      engineRef.current.setVolume(volume);
      engineRef.current.setGainMode(gainMode);
      engineRef.current.setEqGains(eqGains);
      engineRef.current.setPureDirect(pureDirect);
      engineRef.current.setAnalogWarmth(analogWarmth);
      engineRef.current.setCrossfadeDuration(crossfadeDuration);
      engineRef.current.setAutoGainEnabled(autoGain);
      engineRef.current.setLowPowerMode(deepOled.active);
      engineRef.current.setOnAutoGainChange((trimDb, lufs) => {
        setAutoGainTrimDb(trimDb);
        setPerceivedLufs(lufs);
      });
      engineRef.current.syncTrackLoudness(currentTrack, true);
    }
    return engineRef.current;
  }, [
    analogWarmth,
    autoGain,
    crossfadeDuration,
    currentTrack,
    deepOled.active,
    eqGains,
    gainMode,
    pureDirect,
    volume,
  ]);

  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      tracksRef.current.forEach((trk) => {
        if (trk.objectUrl) {
          URL.revokeObjectURL(trk.objectUrl);
        }
        if (trk.coverUrl && trk.coverUrl.startsWith('blob:')) {
          URL.revokeObjectURL(trk.coverUrl);
        }
      });
    };
  }, []);

  const handleNextRef = useRef<() => void>(() => {});
  const autoCrossfadeFiredRef = useRef<boolean>(false);

  const recordRecentPlayback = useCallback(
    (trackId: string, resumeAt = 0, playlistId?: string) => {
      const safeResume = Math.max(0, Math.floor(resumeAt));
      setRecentHistory((prev) => {
        const filtered = prev.filter((item) => item.trackId !== trackId);
        const entry: RecentPlaybackEntry = {
          trackId,
          playedAt: Date.now(),
          resumeAt: safeResume,
          playlistId,
        };
        return [entry, ...filtered].slice(0, MAX_RECENT_PLAYBACK);
      });
    },
    []
  );

  const updateRecentResumePosition = useCallback(
    (trackId: string, seconds: number, totalDuration: number) => {
      const normalized =
        seconds > 5 && totalDuration > 15 && seconds < totalDuration - 5
          ? Math.floor(seconds)
          : 0;
      setRecentHistory((prev) =>
        prev.map((item) =>
          item.trackId === trackId ? { ...item, resumeAt: normalized } : item
        )
      );
    },
    []
  );

  const playTrackById = useCallback(
    (trackId: string, startAt = 0, crossfade = false) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target) return;

      if (target.sourceType === 'file' && !target.objectUrl) {
        // The linked folder lost its permission: ask to reconnect instead of
        // entering a "playing" state with no audio source.
        relinkSourcesRef.current?.();
        return;
      }

      if (currentTrackId && currentTrackId !== target.id) {
        updateRecentResumePosition(currentTrackId, currentTime, duration);
      }

      const engine = getEngine();
      autoCrossfadeFiredRef.current = false;
      setCurrentTrackId(target.id);
      setCurrentTime(startAt);
      setDuration(target.duration);
      setIsPlaying(true);

      recordRecentPlayback(target.id, startAt, activePlaylistId);

      engine.startTrack(
        target,
        startAt,
        () => handleNextRef.current(),
        (t, d) => {
          setCurrentTime(t);
          if (d > 0) setDuration(d);
        },
        crossfade && crossfadeDuration > 0
      );
      setSampleRate(engine.getActualSampleRate());
    },
    [
      activePlaylistId,
      crossfadeDuration,
      currentTime,
      currentTrackId,
      duration,
      getEngine,
      recordRecentPlayback,
      tracks,
      updateRecentResumePosition,
    ]
  );

  // Stable random target for shuffle, kept in state instead of a ref mutated
  // during render: picking it is a side effect, so it belongs in an effect.
  const [shuffleNextId, setShuffleNextId] = useState<string | null>(null);

  useEffect(() => {
    const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
    if (!shuffle || repeat === 'one' || queue.length <= 1) {
      setShuffleNextId(null);
      return;
    }
    if (
      shuffleNextId &&
      shuffleNextId !== currentTrack.id &&
      queue.some((t) => t.id === shuffleNextId)
    ) {
      return;
    }
    const candidates = queue.filter((t) => t.id !== currentTrack.id);
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    setShuffleNextId(picked?.id ?? null);
  }, [currentTrack.id, playbackQueue, repeat, shuffle, shuffleNextId, tracks]);

  const upcomingTrack = useMemo((): Track | null => {
    const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
    if (queue.length === 0) return null;
    if (repeat === 'one') return currentTrack;

    if (shuffle && queue.length > 1) {
      return queue.find((t) => t.id === shuffleNextId) ?? null;
    }

    const idx = queue.findIndex((t) => t.id === currentTrack.id);
    const nextIdx = idx + 1;
    if (nextIdx >= queue.length) {
      return repeat === 'all' ? queue[0] : null;
    }
    return queue[nextIdx];
  }, [currentTrack, playbackQueue, repeat, shuffle, shuffleNextId, tracks]);

  /**
   * Advances the playback queue. Manual skips always move forward (even while
   * Repeat One is active), while automatic advances — track end, pre-end
   * crossfade — honour Repeat One by replaying the same track.
   */
  const advanceToNextTrack = useCallback(
    (manual: boolean) => {
      const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
      const stopPlayback = () => {
        setIsPlaying(false);
        engineRef.current?.pause();
        setCurrentTime(0);
      };

      if (queue.length === 0) {
        stopPlayback();
        return;
      }

      let targetId: string | null = null;
      if (!manual && upcomingTrack) {
        targetId = upcomingTrack.id;
      } else if (!manual && repeat === 'one') {
        targetId = currentTrack.id;
      } else if (shuffle && queue.length > 1) {
        const idx = queue.findIndex((t) => t.id === currentTrack.id);
        let nextIdx = idx;
        do {
          nextIdx = Math.floor(Math.random() * queue.length);
        } while (nextIdx === idx);
        targetId = queue[nextIdx].id;
      } else {
        const idx = queue.findIndex((t) => t.id === currentTrack.id);
        const nextIdx = idx + 1;
        if (nextIdx < queue.length) {
          targetId = queue[nextIdx].id;
        } else {
          // End of the queue: wrap around unless repeating is disabled.
          targetId = repeat === 'off' ? null : queue[0].id;
        }
      }

      if (!targetId) {
        stopPlayback();
        return;
      }

      setShuffleNextId(null);
      playTrackById(targetId, 0, isPlaying);
    },
    [currentTrack.id, isPlaying, playbackQueue, playTrackById, repeat, shuffle, tracks, upcomingTrack]
  );

  // Manual next (deck, keyboard, lock screen): always moves to the next track.
  const handleNext = useCallback(() => advanceToNextTrack(true), [advanceToNextTrack]);
  // Automatic advance (track end, crossfade): respects Repeat One.
  const handleAutoAdvance = useCallback(
    () => advanceToNextTrack(false),
    [advanceToNextTrack]
  );

  useEffect(() => {
    handleNextRef.current = handleAutoAdvance;
  }, [handleAutoAdvance]);

  const handlePrev = useCallback(() => {
    if (currentTime > 3) {
      autoCrossfadeFiredRef.current = false;
      setCurrentTime(0);
      if (isPlaying) {
        getEngine().seek(currentTrack, 0);
      }
      return;
    }
    const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
    if (queue.length === 0) return;
    const idx = queue.findIndex((t) => t.id === currentTrack.id);
    const prevIdx = idx <= 0 ? queue.length - 1 : idx - 1;
    playTrackById(queue[prevIdx].id, 0, isPlaying);
  }, [currentTime, currentTrack, getEngine, isPlaying, playTrackById, playbackQueue, tracks]);

  const handleStepTrack = useCallback(
    (delta: -1 | 1) => {
      const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
      if (queue.length === 0) return;
      const idx = queue.findIndex((t) => t.id === currentTrack.id);
      let targetIdx: number;
      if (shuffle && queue.length > 1) {
        do {
          targetIdx = Math.floor(Math.random() * queue.length);
        } while (targetIdx === idx);
      } else {
        const baseIdx = idx === -1 ? 0 : idx;
        targetIdx = (baseIdx + delta + queue.length) % queue.length;
      }
      playTrackById(queue[targetIdx].id, 0, isPlaying);
    },
    [currentTrack.id, isPlaying, playTrackById, playbackQueue, shuffle, tracks]
  );

  const startOrResumeCurrent = useCallback(() => {
    const engine = getEngine();
    const onEnded = () => handleNextRef.current();
    const onTimeUpdate = (t: number, d: number) => {
      setCurrentTime(t);
      if (d > 0) setDuration(d);
    };
    if (currentTime === 0) {
      engine.startTrack(currentTrack, 0, onEnded, onTimeUpdate);
    } else {
      engine.resume(currentTrack, currentTime, onEnded, onTimeUpdate);
    }
    setIsPlaying(true);
    setSampleRate(engine.getActualSampleRate());
    recordRecentPlayback(currentTrack.id, currentTime, activePlaylistId);
  }, [activePlaylistId, currentTime, currentTrack, getEngine, recordRecentPlayback]);

  const pauseCurrent = useCallback(() => {
    const engine = getEngine();
    engine.pause();
    setIsPlaying(false);
    updateRecentResumePosition(currentTrack.id, currentTime, duration);
  }, [currentTime, currentTrack.id, duration, getEngine, updateRecentResumePosition]);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      pauseCurrent();
    } else {
      startOrResumeCurrent();
    }
  }, [isPlaying, pauseCurrent, startOrResumeCurrent]);

  const handleMediaPlay = useCallback(() => {
    if (!isPlayingRef.current) {
      startOrResumeCurrent();
    }
  }, [startOrResumeCurrent]);

  const handleMediaPause = useCallback(() => {
    if (isPlayingRef.current) {
      pauseCurrent();
    }
  }, [pauseCurrent]);

  // Procedural tracks read their position from the audio clock: the engine owns
  // the schedule, the UI only mirrors it (throttled in Deep OLED Mode).
  useEffect(() => {
    if (!isPlaying || currentTrack.sourceType !== 'synth') return;
    const intervalMs = deepOled.active ? 500 : 250;
    const timer = window.setInterval(() => {
      const position = engineRef.current?.getSynthPosition() ?? 0;
      if (duration > 0 && position >= duration) {
        handleNextRef.current();
        return;
      }
      setCurrentTime(position);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, currentTrack.sourceType, duration, deepOled.active]);

  // Pre-buffer upcoming audio file into standby deck ahead of crossfade / track end
  const isNearEndForPreload =
    duration > 0 && currentTime >= Math.max(0, duration - Math.max(crossfadeDuration + 10, 12));

  useEffect(() => {
    if (!isPlaying || !upcomingTrack || upcomingTrack.sourceType !== 'file') return;
    if (upcomingTrack.id === currentTrack.id && repeat === 'one') return;
    engineRef.current?.preloadNextTrack(upcomingTrack);
  }, [currentTrack.id, isNearEndForPreload, isPlaying, repeat, upcomingTrack]);

  // Trigger smooth pre-end crossfade before track finishes when crossfadeDuration > 0
  useEffect(() => {
    if (!isPlaying || crossfadeDuration <= 0) return;
    if (duration <= crossfadeDuration + 0.5) return;
    if (autoCrossfadeFiredRef.current) return;

    if (upcomingTrack && currentTime >= duration - crossfadeDuration) {
      autoCrossfadeFiredRef.current = true;
      handleNextRef.current();
    }
  }, [crossfadeDuration, currentTime, duration, isPlaying, upcomingTrack]);

  const handleSeek = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, Math.min(duration || seconds, seconds));
      autoCrossfadeFiredRef.current =
        crossfadeDuration > 0 &&
        duration > crossfadeDuration + 0.5 &&
        clamped >= duration - crossfadeDuration;
      setCurrentTime(clamped);
      if (isPlayingRef.current) {
        getEngine().seek(currentTrack, clamped);
      }
    },
    [crossfadeDuration, currentTrack, duration, getEngine]
  );

  const handleVolumeChange = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    if (clamped > 0.01) {
      lastNonZeroVolumeRef.current = clamped;
    }
    setVolume(clamped);
    engineRef.current?.setVolume(clamped);
  }, []);

  useMediaSession({
    track: currentTrack,
    isPlaying,
    currentTime,
    duration,
    onPlay: handleMediaPlay,
    onPause: handleMediaPause,
    onPrev: handlePrev,
    onNext: handleNext,
    onSeek: handleSeek,
  });

  // Global keyboard shortcuts (desktop + hardware keyboards on Android/macOS/Windows/Linux)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return;
        }
        const role = target.getAttribute('role');
        if (
          role === 'slider' &&
          (e.code === 'ArrowLeft' ||
            e.code === 'ArrowRight' ||
            e.code === 'ArrowUp' ||
            e.code === 'ArrowDown' ||
            e.code === 'Home' ||
            e.code === 'End')
        ) {
          return;
        }
        if (e.code === 'Space' && (tag === 'BUTTON' || tag === 'A')) {
          return;
        }
      }

      if (e.code === 'Space' || e.code === 'KeyK') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) {
          handlePrev();
        } else {
          handleSeek(Math.max(0, currentTime - 5));
        }
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) {
          handleNext();
        } else {
          handleSeek(Math.min(duration || currentTime + 5, currentTime + 5));
        }
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(volume + 0.05);
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(volume - 0.05);
      } else if (e.code === 'KeyN') {
        e.preventDefault();
        handleNext();
      } else if (e.code === 'KeyP') {
        e.preventDefault();
        handlePrev();
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        if (volume > 0.01) {
          lastNonZeroVolumeRef.current = volume;
          handleVolumeChange(0);
        } else {
          handleVolumeChange(lastNonZeroVolumeRef.current || 0.75);
        }
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        setShowLyrics((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentTime,
    duration,
    handleNext,
    handlePrev,
    handleSeek,
    handleTogglePlay,
    handleVolumeChange,
    volume,
  ]);

  const handleSelectGainMode = (next: GainMode) => {
    setGainMode(next);
    engineRef.current?.setGainMode(next);
  };

  const handleCycleGainMode = () => {
    const order: GainMode[] = ['LOW', 'HIGH', 'TURBO'];
    const next = order[(order.indexOf(gainMode) + 1) % order.length];
    handleSelectGainMode(next);
  };

  const handleToggleAutoGain = () => {
    const next = !autoGain;
    setAutoGain(next);
    engineRef.current?.setAutoGainEnabled(next);
    if (!next) {
      setAutoGainTrimDb(0);
    } else {
      setAutoGainTrimDb(computeAutoGainTrimDb(currentTrack.loudnessLufs, currentTrack.peakDb));
    }
  };

  const handleChangeCrossfadeDuration = useCallback((seconds: number) => {
    const clamped = Math.max(0, Math.min(10, Math.round(seconds * 2) / 2));
    setCrossfadeDuration(clamped);
    engineRef.current?.setCrossfadeDuration(clamped);
  }, []);

  const fetchCoverForTrack = useCallback(
    async (trackToFetch: Track): Promise<boolean> => {
      setDownloadingCoverIds((prev) => {
        const next = new Set(prev);
        next.add(trackToFetch.id);
        return next;
      });
      setCoverErrors((prev) => {
        if (!prev[trackToFetch.id]) return prev;
        const next = { ...prev };
        delete next[trackToFetch.id];
        return next;
      });

      try {
        const cached = getCachedCover(
          trackToFetch.artist,
          trackToFetch.title,
          trackToFetch.album
        );
        if (cached) {
          setTracks((prev) =>
            prev.map((trk) => {
              const matched =
                trk.id === trackToFetch.id ||
                (!trk.coverUrl &&
                  !isGenericAlbum(trackToFetch.album) &&
                  trk.album.toLowerCase() === trackToFetch.album.toLowerCase());
              if (!matched) return trk;
              if (trk.sourceType === 'file') {
                void updateLocalTrackMetadata(trk.id, {
                  coverSource: 'online',
                  coverRemoteUrl: cached,
                });
              }
              return { ...trk, coverUrl: cached, coverSource: 'online' };
            })
          );
          return true;
        }

        const result = await searchOnlineCoverArt({
          title: trackToFetch.title,
          artist: trackToFetch.artist,
          album: trackToFetch.album,
        });

        if (result?.coverUrl) {
          saveCachedCover(
            trackToFetch.artist,
            trackToFetch.title,
            result.coverUrl,
            trackToFetch.album
          );
          setTracks((prev) =>
            prev.map((trk) => {
              const matched =
                trk.id === trackToFetch.id ||
                (!trk.coverUrl &&
                  !isGenericAlbum(trackToFetch.album) &&
                  trk.album.toLowerCase() === trackToFetch.album.toLowerCase());
              if (!matched) return trk;
              if (trk.sourceType === 'file') {
                void updateLocalTrackMetadata(trk.id, {
                  coverSource: 'online',
                  coverRemoteUrl: result.coverUrl,
                });
              }
              return { ...trk, coverUrl: result.coverUrl, coverSource: 'online' };
            })
          );
          return true;
        }

        setCoverErrors((prev) => ({
          ...prev,
          [trackToFetch.id]: t.err.coverNotFound,
        }));
        return false;
      } finally {
        setDownloadingCoverIds((prev) => {
          const next = new Set(prev);
          next.delete(trackToFetch.id);
          return next;
        });
      }
    },
    [t.err.coverNotFound]
  );

  const handleDownloadTrackCover = useCallback(
    (trackId: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target || downloadingCoverIds.has(trackId)) return;
      void fetchCoverForTrack(target);
    },
    [downloadingCoverIds, fetchCoverForTrack, tracks]
  );

  const handleDownloadAllMissingCovers = useCallback(async () => {
    const missing = tracks.filter((t) => !t.coverUrl);
    if (missing.length === 0 || isBatchDownloadingCovers) return;
    setIsBatchDownloadingCovers(true);
    try {
      for (const trk of missing) {
        await fetchCoverForTrack(trk);
      }
    } finally {
      setIsBatchDownloadingCovers(false);
    }
  }, [fetchCoverForTrack, isBatchDownloadingCovers, tracks]);

  const fetchLyricsForTrack = useCallback(
    async (target: Track, overrideArtist?: string, overrideTitle?: string) => {
      const isManual = overrideArtist !== undefined || overrideTitle !== undefined;
      if (!isManual && (target.lyrics || target.syncedLyrics)) {
        return;
      }

      const searchArtist = (overrideArtist ?? target.artist).trim();
      const searchTitle = (overrideTitle ?? target.title).trim();

      if (!isManual) {
        const cached = getCachedLyrics(searchArtist, searchTitle);
        if (cached) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === target.id
                ? {
                    ...t,
                    lyrics: cached.lyrics,
                    syncedLyrics: cached.syncedLyrics,
                    lyricsSource: 'offline',
                  }
                : t
            )
          );
          return;
        }
      }

      setLyricsLoadingIds((prev) => {
        const next = new Set(prev);
        next.add(target.id);
        return next;
      });
      setLyricsErrors((prev) => {
        if (!prev[target.id]) return prev;
        const next = { ...prev };
        delete next[target.id];
        return next;
      });

      try {
        const result = await searchOnlineLyrics({
          artist: searchArtist,
          title: searchTitle,
          album: target.album,
          duration: target.duration,
        });

        if (result) {
          saveCachedLyrics(searchArtist, searchTitle, result.lyrics, result.syncedLyrics);
          saveCachedLyrics(target.artist, target.title, result.lyrics, result.syncedLyrics);
          if (target.sourceType === 'file') {
            void updateLocalTrackMetadata(target.id, {
              lyrics: result.lyrics,
              syncedLyrics: result.syncedLyrics,
              lyricsSource: 'online',
            });
          }
          setTracks((prev) =>
            prev.map((t) =>
              t.id === target.id
                ? {
                    ...t,
                    lyrics: result.lyrics,
                    syncedLyrics: result.syncedLyrics,
                    lyricsSource: 'online',
                  }
                : t
            )
          );
        } else {
          setLyricsErrors((prev) => ({
            ...prev,
            [target.id]: t.lyrics.notFoundError,
          }));
        }
      } finally {
        setLyricsLoadingIds((prev) => {
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
      }
    },
    [t.lyrics.notFoundError]
  );

  // Automatically fetch lyrics from internet when Lyrics view is open and track lacks offline lyrics
  useEffect(() => {
    if (!autoFetchMetadata) return;
    const lyricsVisible = showLyrics || desktopConsoleTab === 'lyrics';
    if (!lyricsVisible) return;
    if (currentTrack.lyrics || currentTrack.syncedLyrics) return;
    if (lyricsLoadingIds.has(currentTrack.id)) return;
    if (autoSearchedLyricsIdsRef.current.has(currentTrack.id)) return;

    autoSearchedLyricsIdsRef.current.add(currentTrack.id);
    void fetchLyricsForTrack(currentTrack);
  }, [autoFetchMetadata, currentTrack, desktopConsoleTab, fetchLyricsForTrack, lyricsLoadingIds, showLyrics]);

  const handleToggleLyrics = useCallback(() => {
    setShowLyrics((prev) => !prev);
  }, []);

  const handleOpenTrackLyrics = useCallback(
    (trackId: string) => {
      if (trackId !== currentTrackId) {
        playTrackById(trackId, 0);
      }
      setShowLyrics(true);
      setActiveTab('player');
      setDesktopConsoleTab('lyrics');
      const target = tracks.find((t) => t.id === trackId);
      if (target && !target.lyrics && !target.syncedLyrics) {
        autoSearchedLyricsIdsRef.current.add(target.id);
        void fetchLyricsForTrack(target);
      }
    },
    [currentTrackId, fetchLyricsForTrack, playTrackById, tracks]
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

      const parsedLrcs = await Promise.all(
        lrcFiles.map(async (file) => ({
          stem: normalizeFileStem(file.name),
          raw: await file.text(),
        }))
      );

      if (parsedLrcs.length > 0 && audioFiles.length === 0) {
        // Standalone .lrc import: attach to matching track or current active track
        setTracks((prev) =>
          prev.map((trk) => {
            const trkStem = normalizeFileStem(trk.title);
            const matched =
              parsedLrcs.find(
                (l) => l.stem === trkStem || trkStem.includes(l.stem) || l.stem.includes(trkStem)
              ) ?? (parsedLrcs.length === 1 && trk.id === currentTrackId ? parsedLrcs[0] : undefined);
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

      const existingSignatures = new Set<string>(knownFileSignaturesRef.current);
      tracksRef.current.forEach((trk) => {
        if (trk.fileSignature) {
          existingSignatures.add(trk.fileSignature);
        }
      });

      const batchSeen = new Set<string>();
      const filesToImport: { file: File; sig: string }[] = [];
      let matchedExisting = 0;

      for (const file of audioFiles) {
        const sig = computeFileSignature(file);
        const alreadyKnown =
          existingSignatures.has(sig) ||
          batchSeen.has(sig) ||
          tracksRef.current.some(
            (trk) => trk.sourceType === 'file' && trk.notes.includes(`(${file.name})`)
          );
        if (alreadyKnown) {
          matchedExisting += 1;
          continue;
        }
        batchSeen.add(sig);
        knownFileSignaturesRef.current.add(sig);
        filesToImport.push({ file, sig });
      }

      let addedCount = 0;

      await Promise.all(
        filesToImport.map(({ file, sig }, offset) => {
          return new Promise<void>((resolve) => {
            const objectUrl = URL.createObjectURL(file);
            const tempAudio = new Audio(objectUrl);
            const parsedName = parseFilenameArtistTitle(file.name);
            const format = detectAudioFormat(file.name);
            const fileStem = normalizeFileStem(file.name);
            const scannedPath = options?.relativePaths?.get(file);
            const webkitPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
            // Path relative to the folder root (a webkit path includes the root).
            const relativePath = scannedPath
              ? normalizeRelativePath(scannedPath)
              : webkitPath
                ? normalizeRelativePath(webkitPath.split('/').slice(1).join('/'))
                : undefined;
            const matchingLrc = parsedLrcs.find(
              (l) => l.stem === fileStem || fileStem.includes(l.stem) || l.stem.includes(fileStem)
            );
            let settled = false;

            const finish = () => {
              if (!settled) {
                settled = true;
                resolve();
              }
            };

            const fallbackTimer = window.setTimeout(() => {
              URL.revokeObjectURL(objectUrl);
              tempAudio.src = '';
              finish();
            }, 5000);

            tempAudio.addEventListener('error', () => {
              window.clearTimeout(fallbackTimer);
              URL.revokeObjectURL(objectUrl);
              tempAudio.src = '';
              finish();
            });

            tempAudio.addEventListener('loadedmetadata', () => {
              window.clearTimeout(fallbackTimer);
              const dur =
                isFinite(tempAudio.duration) && tempAudio.duration > 0 ? tempAudio.duration : 180;
              tempAudio.src = '';
              const newId = `local-${Date.now()}-${offset}-${Math.random().toString(36).slice(2, 6)}`;

              void extractAudioMetadata(file)
                .then((meta) => {
                  const title = (meta.title || parsedName.title).toUpperCase();
                  const artist = (meta.artist || parsedName.artist || 'ARCHIVO LOCAL').toUpperCase();
                  const album = (meta.album || options?.folderName || 'MEMORIA ANDROID').toUpperCase();

                  const cachedCover = !meta.coverUrl ? getCachedCover(artist, title, album) : undefined;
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
                    duration: dur,
                    format,
                    sampleRate: `${Math.round(sampleRate / 1000)} kHz`,
                    bitDepth: '32-bit',
                    genre: 'Local Hi-Res',
                    notes: `Archivo local importado (${file.name}). Procesado en tiempo real a través de la cadena Biquad DSP y limitador suave.`,
                    coverSource,
                    lyrics,
                    syncedLyrics,
                    lyricsSource,
                    sourceType: 'file',
                    fileSignature: sig,
                    sourceFolderId: options?.sourceFolderId,
                    relativePath,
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

                  void measureAudioFileLoudness(file).then((analysis) => {
                    if (!analysis) return;
                    // The decoder knows the file's real rate; until now the track was
                    // labelled with the device output rate, which is misleading in a
                    // player that advertises sample rates.
                    const detectedRate = analysis.sampleRate
                      ? `${Math.round(analysis.sampleRate / 1000)} kHz`
                      : undefined;
                    void updateLocalTrackMetadata(newId, {
                      loudnessLufs: analysis.loudnessLufs,
                      peakDb: analysis.peakDb,
                      ...(detectedRate ? { sampleRate: detectedRate } : {}),
                    });
                    setTracks((prev) =>
                      prev.map((trk) => {
                        if (trk.id !== newId) return trk;
                        const updated: Track = {
                          ...trk,
                          loudnessLufs: analysis.loudnessLufs,
                          peakDb: analysis.peakDb,
                          ...(detectedRate ? { sampleRate: detectedRate } : {}),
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
        })
      );

      return { added: addedCount, matched: matchedExisting };
    },
    [activePlaylistId, currentTrackId, fetchCoverForTrack, sampleRate]
  );

  const scanDirectoryHandle = useCallback(
    async (folder: LibraryFolderRecord, requestPermissionIfPrompt: boolean): Promise<boolean> => {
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
      const result = await handleFilesSelected(scanned.files, {
        sourceFolderId: folder.id,
        folderName: folder.name,
        relativePaths: scanned.relativePaths,
        linkedHandle: true,
      });

      const updated: LibraryFolderRecord = {
        ...folder,
        lastScannedAt: Date.now(),
        trackCount: result.added + result.matched,
      };
      await saveLibraryFolder(updated);
      setLibraryFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)));
      return true;
    },
    [handleFilesSelected]
  );
  scanDirectoryHandleRef.current = scanDirectoryHandle;

  const handleAddLibraryFolder = useCallback(async () => {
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
      await scanDirectoryHandle(record, true);
    } finally {
      setIsScanningLibrary(false);
    }
  }, [scanDirectoryHandle]);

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
    [handleFilesSelected, t.settings.sourceKindDirectory]
  );

  const handleAddLibraryPath = useCallback(async (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    if (libraryFoldersRef.current.some((f) => f.pathLabel === trimmed)) return;

    const segments = trimmed.split(/[\\/]+/).filter(Boolean);
    const name = segments[segments.length - 1] || trimmed;

    const record: LibraryFolderRecord = {
      id: `path-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      pathLabel: trimmed,
      kind: 'path',
      addedAt: Date.now(),
      lastScannedAt: null,
      trackCount: 0,
    };

    await saveLibraryFolder(record);
    setLibraryFolders((prev) => [...prev, record]);
  }, []);

  const handleRescanFolder = useCallback(
    async (folderId: string) => {
      const folder = libraryFoldersRef.current.find((f) => f.id === folderId);
      if (!folder) return;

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
    [scanDirectoryHandle]
  );

  const handleScanAllFolders = useCallback(async () => {
    const folders = libraryFoldersRef.current;
    if (folders.length === 0) return;

    const handleFolders = folders.filter((f) => f.kind === 'handle' && f.handle);
    if (handleFolders.length === 0) {
      await handleRescanFolder(folders[0].id);
      return;
    }

    setIsScanningLibrary(true);
    try {
      for (const folder of handleFolders) {
        await scanDirectoryHandle(folder, true);
      }
    } finally {
      setIsScanningLibrary(false);
    }
  },     [handleRescanFolder, scanDirectoryHandle]
  );
  relinkSourcesRef.current = () => {
    void handleScanAllFolders();
  };

  const handleRemoveLibraryFolder = useCallback(async (folderId: string) => {
    await deleteLibraryFolder(folderId);
    setLibraryFolders((prev) => prev.filter((f) => f.id !== folderId));
  }, []);

  const handleRemoveTrack = (id: string) => {
    void deleteLocalTrack(id);
    const target = tracksRef.current.find((t) => t.id === id);
    if (target?.fileSignature) {
      knownFileSignaturesRef.current.delete(target.fileSignature);
    }
    if (target?.objectUrl) {
      URL.revokeObjectURL(target.objectUrl);
    }
    if (target?.coverUrl && target.coverUrl.startsWith('blob:')) {
      URL.revokeObjectURL(target.coverUrl);
    }

    // The next state is computed before updating: starting playback inside a
    // state updater is a side effect React may run twice.
    const remaining = tracksRef.current.filter((t) => t.id !== id);
    setTracks(remaining);
    if (id === currentTrackId && remaining.length > 0) {
      playTrackById(remaining[0].id, 0);
    }

    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.trackIds.includes(id)
          ? {
              ...pl,
              trackIds: pl.trackIds.filter((tid) => tid !== id),
              updatedAt: Date.now(),
            }
          : pl
      )
    );

    setRecentHistory((prev) => prev.filter((item) => item.trackId !== id));
  };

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
    setActiveTab(tab);
    if (tab !== 'player') {
      setDesktopConsoleTab(tab);
    }
  };

  const getSpectrum = useCallback(() => {
    return engineRef.current ? engineRef.current.getSpectrumData() : EMPTY_ANALYSER_FRAME;
  }, []);

  const getWaveform = useCallback(() => {
    return engineRef.current ? engineRef.current.getWaveformData() : EMPTY_ANALYSER_FRAME;
  }, []);

  return (
    <DeepOledProvider value={deepOledContextValue}>
      <MotionConfig reducedMotion={deepOled.active ? 'always' : 'user'}>
        <div
          className={`min-h-dvh bg-[#DDE1E8] dark:bg-[#0B0C0F] text-[#111317] dark:text-[#F3F4F6] flex flex-col transition-colors duration-200 ${
            deepOled.active ? 'deep-oled-active' : ''
          }`}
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

          {/* Desktop Studio Header (Clean 3-Zone Contract) */}
          <header className="hidden lg:flex items-center justify-between gap-8 px-8 py-4 border-b border-black/10 dark:border-white/10 bg-[#ECEFF4]/90 dark:bg-[#13151A]/90 backdrop-blur-md transition-colors duration-200">
            <a
              href="#top"
              className="font-display text-2xl font-bold tracking-wider uppercase text-[#111317] dark:text-[#F3F4F6] whitespace-nowrap shrink-0"
            >
              Monolith Hi-Fi
            </a>

            <nav className="flex items-center gap-6 text-sm font-semibold text-neutral-600 dark:text-neutral-300">
              <button
                type="button"
                onClick={() => handleDockSelectTab('library')}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  desktopConsoleTab === 'library'
                    ? 'text-[#FF4D00]'
                    : 'hover:text-[#111317] dark:hover:text-white'
                }`}
              >
                {t.app.navLibrary}
              </button>
              <button
                type="button"
                onClick={() => handleDockSelectTab('eq')}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  desktopConsoleTab === 'eq'
                    ? 'text-[#FF4D00]'
                    : 'hover:text-[#111317] dark:hover:text-white'
                }`}
              >
                {t.app.navEq}
              </button>
              <button
                type="button"
                onClick={() => handleDockSelectTab('spectrum')}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  desktopConsoleTab === 'spectrum'
                    ? 'text-[#FF4D00]'
                    : 'hover:text-[#111317] dark:hover:text-white'
                }`}
              >
                {t.app.navSpectrum}
              </button>
              <button
                type="button"
                onClick={() => setDesktopConsoleTab('lyrics')}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  desktopConsoleTab === 'lyrics'
                    ? 'text-[#FF4D00]'
                    : 'hover:text-[#111317] dark:hover:text-white'
                }`}
              >
                {t.app.navLyrics}
              </button>
            </nav>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                aria-label={t.settings.buttonLabel}
                title={t.settings.buttonLabel}
                className="relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#E2E5EC] dark:bg-[#23262F] hover:bg-[#D5D9E2] dark:hover:bg-[#2E323E] text-[#111317] dark:text-[#F3F4F6] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Settings className="w-4 h-4 text-[#FF4D00] shrink-0" />
                <span>{t.settings.buttonLabel}</span>
                {updateStatus === 'available' && (
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 rounded-full bg-[#FF4D00] shrink-0"
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#090A0C] dark:bg-[#FF4D00] hover:bg-[#1E2128] dark:hover:bg-[#E04300] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-[#FF4D00] dark:text-white" />
                <span>{t.app.loadAudio}</span>
              </button>
            </div>
          </header>

          {/* Main Responsive Workspace */}
          <main className="flex-1 w-full max-w-7xl mx-auto lg:px-8 lg:py-6 flex flex-col lg:flex-row items-stretch justify-center gap-6">
            {/* LEFT COLUMN: Sculpted Android Hi-Fi Hardware Chassis */}
            <section
              aria-label={t.app.playerAria}
              className="w-full lg:w-[404px] xl:w-[424px] shrink-0 flex flex-col items-center justify-center"
            >
              {/* Aluminum / Titanium Android Device Outer Frame */}
              <div className="w-full max-w-[430px] lg:rounded-[38px] bg-gradient-to-b from-[#FFFFFF] via-[#E4E7ED] to-[#C8CED8] dark:from-[#2F3440] dark:via-[#1E2128] dark:to-[#111318] p-0 sm:p-2 lg:p-[10px] shadow-[0_36px_75px_rgba(17,19,23,0.32),0_12px_26px_rgba(17,19,23,0.18),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_36px_80px_rgba(0,0,0,0.78),0_12px_28px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.14)] border border-white/80 dark:border-white/10 relative transition-colors duration-200">
                {/* Physical Left-Side Knurled Volume Wheel Guard aligned with narrower half-wheel */}
                <div
                  aria-hidden="true"
                  className="hidden lg:flex flex-col justify-between py-2 px-0.5 absolute -left-[7px] bottom-[154px] w-[7px] h-[160px] rounded-l-lg bg-[#23262F] dark:bg-[#0D0E12] border-y border-l border-black/25 dark:border-white/15 shadow-[-4px_4px_12px_rgba(0,0,0,0.35)]"
                >
                  {Array.from({ length: 14 }).map((_, i) => (
                    <span key={i} className="w-full h-[2px] bg-[#FF4D00]/75 rounded-full" />
                  ))}
                </div>

                {/* Inner Screen Container */}
                <div className="w-full min-h-dvh sm:min-h-0 sm:rounded-[30px] overflow-hidden bg-[#F2F3F5] dark:bg-[#191B22] flex flex-col justify-between shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)] transition-colors duration-200">
                  {/* Single Mounted Player Deck (always visible on lg+, toggled on mobile) */}
                  <div className={activeTab === 'player' ? '' : 'hidden lg:block'}>
                    <CyberOledScreen
                      track={currentTrack}
                      queueTracks={playbackQueue}
                      isPlaying={isPlaying}
                      currentTime={currentTime}
                      duration={duration}
                      gainMode={gainMode}
                      pureDirect={pureDirect}
                      analogWarmth={analogWarmth}
                      autoGain={autoGain}
                      autoGainTrimDb={autoGainTrimDb}
                      actualSampleRate={sampleRate}
                      showLyrics={showLyrics}
                      lyricsLoading={lyricsLoadingIds.has(currentTrack.id)}
                      lyricsError={lyricsErrors[currentTrack.id] ?? null}
                      coverLoading={downloadingCoverIds.has(currentTrack.id)}
                      coverError={coverErrors[currentTrack.id] ?? null}
                      getSpectrumData={getSpectrum}
                      onSeek={handleSeek}
                      onToggleLyrics={handleToggleLyrics}
                      onDownloadCover={() => handleDownloadTrackCover(currentTrack.id)}
                      onSearchLyrics={(artist, title) =>
                        void fetchLyricsForTrack(currentTrack, artist, title)
                      }
                      onSelectTrack={(id) => playTrackById(id, 0, isPlaying)}
                      onStepTrack={handleStepTrack}
                    />
                    <HardwareDeck
                      track={currentTrack}
                      isPlaying={isPlaying}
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
                      hapticEnabled={hapticFeedback}
                      dockFloatingBevels={dockFloatingBevels}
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
                      onToggleDark={() => setIsDark((d) => !d)}
                      onToggleLyrics={handleToggleLyrics}
                      onOpenSettings={() => setIsSettingsOpen(true)}
                    />
                  </div>

                  {/* Mobile Sub-Views (Library / EQ / Spectrum) inside Android Shell */}
                  {activeTab !== 'player' && (
                    <div
                      dir={dir}
                      className="flex flex-col h-full min-h-[700px] lg:hidden bg-[#F2F3F5] dark:bg-[#191B22] transition-colors duration-200"
                    >
                      {/* Compact OLED Mini-Header for Mobile Sub-views */}
                      <div className="bg-[#090A0C] text-white px-4 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-display text-base font-bold uppercase">
                            <AutoScrollText text={currentTrack.title} className="w-full" />
                          </div>
                          <div className="font-mono text-[10px] text-[#FF4D00] flex items-center gap-1 min-w-0">
                            <AutoScrollText
                              text={`${currentTrack.artist} · ${currentTrack.album}`}
                              className="min-w-0"
                            />
                            <span aria-hidden="true" className="shrink-0">
                              ·
                            </span>
                            <span className="shrink-0">{currentTrack.format}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={handlePrev}
                            aria-label={t.deck.prev}
                            className="haptic-btn w-9 h-9 rounded-full bg-[#1C1E22] text-[#FF4D00] flex items-center justify-center cursor-pointer"
                          >
                            <SkipBack className="w-3.5 h-3.5 fill-current relative z-10" />
                          </button>
                          <button
                            type="button"
                            onClick={handleTogglePlay}
                            aria-label={isPlaying ? t.deck.pause : t.deck.play}
                            className="haptic-btn w-10 h-10 rounded-full bg-[#FF4D00] hover:bg-[#FF4D00]/85 text-white flex items-center justify-center cursor-pointer"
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
                            className="haptic-btn w-9 h-9 rounded-full bg-[#1C1E22] text-[#FF4D00] flex items-center justify-center cursor-pointer"
                          >
                            <SkipForward className="w-3.5 h-3.5 fill-current relative z-10" />
                          </button>
                        </div>
                      </div>

                      <div className="flex-1 p-4 overflow-y-auto">
                        <AnimatePresence mode="wait" initial={false}>
                          <motion.div
                            key={activeTab}
                            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                            className="h-full"
                          >
                            {activeTab === 'library' && (
                              <SuspensePanel component={LibraryPanel}
                                tracks={tracks}
                                playlists={playlists}
                                activePlaylistId={activePlaylistId}
                                savedPlaylistId={savedPlaylistId}
                                recentHistory={recentHistory}
                                currentTrackId={currentTrack.id}
                                isPlaying={isPlaying}
                                downloadingCoverIds={downloadingCoverIds}
                                isBatchDownloadingCovers={isBatchDownloadingCovers}
                                onSelectTrack={(id) => playTrackById(id, 0, isPlaying)}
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
                                onRemoveTrack={handleRemoveTrack}
                                onDownloadTrackCover={handleDownloadTrackCover}
                                onDownloadAllMissingCovers={() =>
                                  void handleDownloadAllMissingCovers()
                                }
                                onOpenTrackLyrics={handleOpenTrackLyrics}
                                pendingSourceCount={pendingSourceCount}
                                onRelinkSources={() => relinkSourcesRef.current?.()}
                              />
                            )}
                            {activeTab === 'eq' && (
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
                            {activeTab === 'spectrum' && (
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
                          onClick={() => setActiveTab('player')}
                          className="px-3 py-2 rounded-xl bg-[#090A0C] dark:bg-[#272B35] text-white text-xs font-semibold min-h-[40px] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {t.app.deck}
                        </button>
                        <div className="flex items-center gap-1.5 min-w-0">
                          {(['library', 'eq', 'spectrum'] as const).map((tab) => {
                            const isTabActive = activeTab === tab;
                            return (
                              <div key={tab} className="relative">
                                <AmbientGlow
                                  active={isTabActive}
                                  pulse={isTabActive && isPlaying}
                                  intensity="subtle"
                                  className="-inset-1 rounded-xl"
                                />
                                <button
                                  type="button"
                                  onClick={() => setActiveTab(tab)}
                                  className={`relative z-10 px-2.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] whitespace-nowrap transition-colors cursor-pointer ${
                                    isTabActive
                                      ? 'bg-[#FF4D00] text-white'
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
                            onClick={() => setIsDark((d) => !d)}
                            aria-label={isDark ? t.app.toLight : t.app.toDark}
                            className="w-10 h-10 rounded-xl bg-[#1C1E22] dark:bg-[#2A2E38] text-white flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            {isDark ? (
                              <Sun className="w-4 h-4 text-[#FF4D00]" />
                            ) : (
                              <Moon className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* RIGHT COLUMN (Desktop Studio Console): Full-Height Library, 10-Band EQ, Oscilloscope & Lyrics */}
            <section
              aria-label={t.app.consoleAria}
              dir={dir}
              className="hidden lg:flex flex-1 flex-col bg-[#F2F3F5] dark:bg-[#181A20] rounded-[32px] p-6 shadow-[0_28px_64px_rgba(17,19,23,0.16),0_8px_20px_rgba(17,19,23,0.08),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_28px_64px_rgba(0,0,0,0.62),0_8px_20px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.08)] border border-white/80 dark:border-white/10 min-h-[690px] transition-colors duration-200"
            >
              {/* Console Top Strip */}
              <div className="flex items-center justify-between gap-4 mb-5">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E2E5EC] dark:bg-[#23262F]">
                  {(
                    [
                      { id: 'library', label: t.app.navLibrary },
                      { id: 'eq', label: t.app.navEq },
                      { id: 'spectrum', label: t.app.navSpectrum },
                      { id: 'lyrics', label: t.app.navLyrics },
                    ] as const
                  ).map((tab) => {
                    const isTabActive = desktopConsoleTab === tab.id;
                    return (
                      <div key={tab.id} className="relative">
                        <AmbientGlow
                          active={isTabActive}
                          pulse={isTabActive && isPlaying}
                          intensity="subtle"
                          className="-inset-1 rounded-xl"
                        />
                        <button
                          type="button"
                          onClick={() => setDesktopConsoleTab(tab.id)}
                          className={`relative z-10 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isTabActive
                              ? 'bg-[#090A0C] dark:bg-[#FF4D00] text-white shadow-sm'
                              : 'text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                          }`}
                        >
                          {tab.label}
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2.5">
                  <div className="font-mono text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                    {currentTrack.format} · {currentTrack.bitDepth} · {currentTrack.sampleRate}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsDark((d) => !d)}
                    aria-label={isDark ? t.app.toLight : t.app.toDark}
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#E2E5EC] dark:bg-[#23262F] hover:bg-[#D5D9E2] dark:hover:bg-[#2E323E] text-[#111317] dark:text-[#F3F4F6] transition-colors cursor-pointer shrink-0"
                  >
                    {isDark ? (
                      <Sun className="w-4 h-4 text-[#FF4D00]" />
                    ) : (
                      <Moon className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 flex flex-col">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={desktopConsoleTab}
                    initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="flex-1 min-h-0 flex flex-col"
                  >
                    {desktopConsoleTab === 'library' && (
                      <SuspensePanel component={LibraryPanel}
                        tracks={tracks}
                        playlists={playlists}
                        activePlaylistId={activePlaylistId}
                        savedPlaylistId={savedPlaylistId}
                        recentHistory={recentHistory}
                        currentTrackId={currentTrack.id}
                        isPlaying={isPlaying}
                        downloadingCoverIds={downloadingCoverIds}
                        isBatchDownloadingCovers={isBatchDownloadingCovers}
                        onSelectTrack={(id) => playTrackById(id, 0, isPlaying)}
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
                        onRemoveTrack={handleRemoveTrack}
                        onDownloadTrackCover={handleDownloadTrackCover}
                        onDownloadAllMissingCovers={() => void handleDownloadAllMissingCovers()}
                        onOpenTrackLyrics={handleOpenTrackLyrics}
                        pendingSourceCount={pendingSourceCount}
                        onRelinkSources={() => relinkSourcesRef.current?.()}
                      />
                    )}

                    {desktopConsoleTab === 'eq' && (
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

                    {desktopConsoleTab === 'spectrum' && (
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

                    {desktopConsoleTab === 'lyrics' && (
                      <SuspensePanel component={LyricsPanel}
                        track={currentTrack}
                        currentTime={currentTime}
                        isPlaying={isPlaying}
                        lyricsLoading={lyricsLoadingIds.has(currentTrack.id)}
                        lyricsError={lyricsErrors[currentTrack.id] ?? null}
                        coverLoading={downloadingCoverIds.has(currentTrack.id)}
                        onSeek={handleSeek}
                        onSearchLyrics={(artist, title) =>
                          void fetchLyricsForTrack(currentTrack, artist, title)
                        }
                        onDownloadCover={() => handleDownloadTrackCover(currentTrack.id)}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </section>
          </main>

          <SuspensePanel component={SettingsModal}
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            isDark={isDark}
            onSetDark={setIsDark}
            hapticFeedback={hapticFeedback}
            onToggleHapticFeedback={handleToggleHapticFeedback}
            dockFloatingBevels={dockFloatingBevels}
            onToggleDockFloatingBevels={handleToggleDockFloatingBevels}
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
            libraryFolders={libraryFolders}
            localTracksCount={tracks.filter((trk) => trk.sourceType === 'file').length}
            isScanningLibrary={isScanningLibrary}
            includeSubfolders={includeSubfolders}
            onToggleIncludeSubfolders={handleToggleIncludeSubfolders}
            autoScanFolders={autoScanFolders}
            onToggleAutoScanFolders={handleToggleAutoScanFolders}
            autoFetchMetadata={autoFetchMetadata}
            onToggleAutoFetchMetadata={handleToggleAutoFetchMetadata}
            onAddLibraryFolder={() => void handleAddLibraryFolder()}
            onAddLibraryPath={(pathLabel) => void handleAddLibraryPath(pathLabel)}
            onRescanFolder={(folderId) => void handleRescanFolder(folderId)}
            onScanAllFolders={() => void handleScanAllFolders()}
            onRemoveLibraryFolder={(folderId) => void handleRemoveLibraryFolder(folderId)}
            onTriggerImportFiles={() => fileInputRef.current?.click()}
            autoCheckEnabled={autoUpdateCheck}
            onToggleAutoCheck={handleToggleAutoUpdateCheck}
            updateFeedUrl={updateFeedUrl}
            onSaveUpdateFeedUrl={handleSaveUpdateFeedUrl}
            updateStatus={updateStatus}
            updateResult={updateResult}
            onCheckUpdatesNow={() => void runUpdateCheck()}
          />
        </div>
      </MotionConfig>
    </DeepOledProvider>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <MonolithApp />
    </LanguageProvider>
  );
}
