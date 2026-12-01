import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HiFiAudioEngine } from '../audio/hifiEngine';
import type { DeepOledPreference } from '../context/DeepOledContext';
import { DEFAULT_TRACKS, EMPTY_TRACK } from '../data/tracks';
import { useDeepOledMode } from './useDeepOledMode';
import { useMediaSession } from './useMediaSession';
import { useNativeMediaSession } from './useNativeMediaSession';
import type { GainMode, Playlist, RecentPlaybackEntry, RepeatMode, Track } from '../types/audio';
import { computeAutoGainTrimDb, TARGET_LUFS } from '../utils/loudnessAnalyzer';
import { setDesktopPlaybackActive } from '../utils/platform';
import {
  appendQueueId,
  computeNextTrackId,
  findPlayableTrack,
  insertIdAfterCurrent,
  moveQueueItem,
  removeQueueItemAt,
  resolvePlayableTrackId,
} from '../utils/playbackQueue';
import type { StoredQueueOrder } from '../utils/queueOrderStorage';
import {
  LIBRARY_CONTAINER_ID,
  QUEUE_ORDER_STORAGE_KEY,
  parseQueueOrderStore,
  readQueueOrder,
  reconcileQueueOrder,
  serializeQueueOrderStore,
  writeQueueOrder,
} from '../utils/queueOrderStorage';
import type { SleepTimerChoice } from '../utils/sleepTimer';
import { sleepStopsBeforeAdvance } from '../utils/sleepTimer';

const CURRENT_TRACK_STORAGE_KEY = 'monolith-current-track-v1';
const AUTOGAIN_STORAGE_KEY = 'monolith-autogain-v1';
const CROSSFADE_STORAGE_KEY = 'monolith-crossfade-v1';
const DEEP_OLED_STORAGE_KEY = 'monolith-deep-oled-v1';
const VOLUME_STORAGE_KEY = 'monolith-volume-v1';
const DEFAULT_VOLUME = 0.75;
const GAIN_MODE_STORAGE_KEY = 'monolith-gain-mode-v1';
const RESUME_POSITION_STORAGE_KEY = 'monolith-resume-position-v1';
const MAX_RECENT_PLAYBACK = 10;
/** How often the last position is written to storage while audio plays. */
const RESUME_FLUSH_MS = 5000;
/** A position this close to the end restarts the track on the next load. */
const RESUME_END_GUARD_SECONDS = 3;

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

export function loadInitialVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    // A missing key must not read as 0 (Number(null) is 0), or a first run
    // would come up silent instead of at the default level.
    if (raw !== null) {
      const saved = Number(raw);
      if (Number.isFinite(saved) && saved >= 0 && saved <= 1) return saved;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_VOLUME;
}

/** Manual queue order saved for one container, if it ever had one. */
function loadStoredQueueOrder(containerId: string): StoredQueueOrder | null {
  try {
    const store = parseQueueOrderStore(localStorage.getItem(QUEUE_ORDER_STORAGE_KEY));
    return readQueueOrder(store, containerId);
  } catch {
    return null;
  }
}

/**
 * Saves one container's order and leaves every other container's entry alone:
 * the map is read, one key replaced, and written back.
 */
function saveStoredQueueOrder(order: StoredQueueOrder): void {
  try {
    const store = parseQueueOrderStore(localStorage.getItem(QUEUE_ORDER_STORAGE_KEY));
    const next = writeQueueOrder(store, order.containerId, order.trackIds);
    localStorage.setItem(QUEUE_ORDER_STORAGE_KEY, serializeQueueOrderStore(next));
  } catch {
    // ignore storage errors
  }
}

export function loadInitialGainMode(): GainMode {
  try {
    const saved = localStorage.getItem(GAIN_MODE_STORAGE_KEY);
    if (saved === 'LOW' || saved === 'HIGH' || saved === 'TURBO') return saved;
  } catch {
    // ignore storage errors
  }
  return 'HIGH';
}

interface ResumePosition {
  id: string;
  position: number;
}

/** Last known position of `trackId`, or 0 when there is nothing to resume. */
export function readResumePosition(trackId: string, duration: number): number {
  try {
    const raw = localStorage.getItem(RESUME_POSITION_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<ResumePosition>;
    if (parsed.id !== trackId || typeof parsed.position !== 'number') return 0;
    if (!Number.isFinite(parsed.position)) return 0;
    const position = Math.max(0, parsed.position);
    if (duration > 0 && position >= duration - RESUME_END_GUARD_SECONDS) return 0;
    return position;
  } catch {
    return 0;
  }
}

export function writeResumePosition(trackId: string, position: number, duration: number): void {
  if (!trackId) return;
  const nearEnd = duration > 0 && position >= duration - RESUME_END_GUARD_SECONDS;
  const payload: ResumePosition = {
    id: trackId,
    // Tenth of a second is enough to resume and keeps the payload readable.
    position: nearEnd ? 0 : Math.round(Math.max(0, position) * 10) / 10,
  };
  try {
    localStorage.setItem(RESUME_POSITION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

/**
 * Position of the stored current track, read before the first render. The
 * duration is unknown until the library restores, so the stored one stands in.
 */
export function loadInitialCurrentTime(): number {
  try {
    const id = localStorage.getItem(CURRENT_TRACK_STORAGE_KEY);
    if (!id) return 0;
    return readResumePosition(id, 0);
  } catch {
    return 0;
  }
}

export interface PlaybackQueueOptions {
  engineRef: MutableRefObject<HiFiAudioEngine | null>;
  /** Mirrors owned here but created by the caller: the library hook reads them
   *  before the player exists. */
  currentTrackIdRef: MutableRefObject<string>;
  isPlayingRef: MutableRefObject<boolean>;
  tracks: Track[];
  activePlaylistId: string;
  activePlaylist: Playlist | null;
  eqGains: number[];
  pureDirect: boolean;
  analogWarmth: boolean;
  sampleRate: number;
  setSampleRate: Dispatch<SetStateAction<number>>;
  /** Rate last requested from the browser (null when nothing asked for one). */
  setRequestedSampleRate: Dispatch<SetStateAction<number | null>>;
  /** Output device picked in settings; null follows the system default. */
  outputDeviceId: string | null;
  setRecentHistory: Dispatch<SetStateAction<RecentPlaybackEntry[]>>;
  relinkSourcesRef: MutableRefObject<(() => void) | null>;
  /**
   * Fetches the bytes of a track that only keeps a reference to its file, like
   * the Android SAF folders. Optional: the web has real object URLs already.
   */
  resolveTrackSource?: (track: Track) => Promise<string | null>;
  /** Keyboard shortcut for the lyrics panel (L). */
  onToggleLyrics: () => void;
  /** A track actually began playing: the library counts it here, once. */
  onTrackStarted: (trackId: string) => void;
  /** Sleep timer mode; the end modes turn the next automatic advance into a stop. */
  sleepTimer?: SleepTimerChoice;
  /** The sleep timer stopped playback at a track or album boundary. */
  onSleepStop?: () => void;
}

/**
 * Owns the player: the audio engine, the queue it walks, the transport
 * controls and everything that has to stay in sync with the engine clock.
 * Local-library data arrives as props; nothing here knows about IndexedDB.
 */
export function usePlaybackQueue({
  engineRef,
  currentTrackIdRef,
  isPlayingRef,
  tracks,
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
  resolveTrackSource,
  onToggleLyrics,
  onTrackStarted,
  sleepTimer = 'off',
  onSleepStop,
}: PlaybackQueueOptions) {
  const [currentTrackId, setCurrentTrackId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CURRENT_TRACK_STORAGE_KEY);
      if (saved) return saved;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_TRACKS[0]?.id ?? '';
  });
  currentTrackIdRef.current = currentTrackId;

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  isPlayingRef.current = isPlaying;

  const [deepOledPreference, setDeepOledPreference] = useState<DeepOledPreference>(() =>
    loadInitialDeepOledPreference()
  );
  const deepOled = useDeepOledMode(isPlaying, deepOledPreference);

  useEffect(() => {
    engineRef.current?.setLowPowerMode(deepOled.active);
  }, [deepOled.active, engineRef]);

  const [currentTime, setCurrentTime] = useState<number>(loadInitialCurrentTime);
  /**
   * Bumped by every jump in the playhead (seek, prev rewind, same-track restart):
   * both media sessions re-publish the position on it.
   */
  const [positionRevision, setPositionRevision] = useState(0);
  const [duration, setDuration] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(CURRENT_TRACK_STORAGE_KEY);
      const found = saved ? tracks.find((trk) => trk.id === saved) : undefined;
      if (found) return found.duration;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_TRACKS[0]?.duration ?? 0;
  });

  const [volume, setVolume] = useState<number>(loadInitialVolume);
  const lastNonZeroVolumeRef = useRef<number>(volume > 0.01 ? volume : DEFAULT_VOLUME);
  const [gainMode, setGainMode] = useState<GainMode>(loadInitialGainMode);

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
    computeAutoGainTrimDb(DEFAULT_TRACKS[0]?.loudnessLufs, DEFAULT_TRACKS[0]?.peakDb)
  );
  const [perceivedLufs, setPerceivedLufs] = useState<number>(
    DEFAULT_TRACKS[0]?.loudnessLufs ?? TARGET_LUFS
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

  // A build without demo tracks starts with an empty library: the deck shows
  // the empty slot instead of dereferencing a track that does not exist.
  const currentTrack = tracks.find((t) => t.id === currentTrackId) ?? tracks[0] ?? EMPTY_TRACK;

  const activeQueueTracks = useMemo(() => {
    if (!activePlaylist) return tracks;
    const byId = new Map(tracks.map((t) => [t.id, t]));
    return activePlaylist.trackIds
      .map((id) => byId.get(id))
      .filter((t): t is Track => Boolean(t));
  }, [activePlaylist, tracks]);

  const containerQueue = useMemo(() => {
    if (
      activePlaylist &&
      activeQueueTracks.length > 0 &&
      activeQueueTracks.some((t) => t.id === currentTrack.id)
    ) {
      return activeQueueTracks;
    }
    return tracks;
  }, [activePlaylist, activeQueueTracks, currentTrack.id, tracks]);

  /**
   * Editing the queue builds a manual order from whatever is playing now. The
   * order is saved as track ids under the container that built it, so a reload
   * comes back to the same list while another playlist never inherits an order
   * it did not build. The container id travels inside the state: an order can
   * never be written under a container it was not built for.
   */
  const queueContainerId = activePlaylist?.id ?? LIBRARY_CONTAINER_ID;
  const [queueOrder, setQueueOrder] = useState<StoredQueueOrder | null>(() =>
    loadStoredQueueOrder(queueContainerId)
  );

  // Opening another container reads its own entry instead of carrying the
  // previous list over; the id check keeps the first render's read intact.
  useEffect(() => {
    setQueueOrder((prev) =>
      prev?.containerId === queueContainerId ? prev : loadStoredQueueOrder(queueContainerId)
    );
  }, [queueContainerId]);

  useEffect(() => {
    if (!queueOrder) return;
    saveStoredQueueOrder(queueOrder);
  }, [queueOrder]);

  /** A saved order only applies to the container that owns it. */
  const manualOrder = queueOrder?.containerId === queueContainerId ? queueOrder.trackIds : null;

  const playbackQueue = useMemo(() => {
    if (!manualOrder) return containerQueue;
    const byId = new Map(tracks.map((track) => [track.id, track]));
    // Reading is a projection: tracks the library lost drop out and new ones
    // join the end without rewriting the order that was saved.
    return reconcileQueueOrder({
      orderedIds: manualOrder,
      containerIds: containerQueue.map((track) => track.id),
      knownIds: tracks.map((track) => track.id),
    })
      .map((id) => byId.get(id))
      .filter((track): track is Track => Boolean(track));
  }, [containerQueue, manualOrder, tracks]);

  const editQueue = useCallback(
    (update: (ids: string[]) => string[]) => {
      setQueueOrder({
        containerId: queueContainerId,
        // The edit starts from what is on screen, so ids the library already
        // lost are pruned here and never saved again.
        trackIds: update(playbackQueue.map((track) => track.id)),
      });
    },
    [playbackQueue, queueContainerId]
  );

  const handleQueueMove = useCallback(
    (from: number, to: number) => editQueue((queue) => moveQueueItem(queue, from, to)),
    [editQueue]
  );

  const handleQueueRemove = useCallback(
    (index: number) => editQueue((queue) => removeQueueItemAt(queue, index)),
    [editQueue]
  );

  const queueTrack = useCallback(
    (trackId: string): Track | null => tracks.find((track) => track.id === trackId) ?? null,
    [tracks]
  );

  const handlePlayNext = useCallback(
    (trackId: string) => {
      if (!queueTrack(trackId)) return;
      editQueue((ids) => insertIdAfterCurrent(ids, trackId, currentTrackId));
    },
    [currentTrackId, editQueue, queueTrack]
  );

  const handleAddToQueue = useCallback(
    (trackId: string) => {
      if (!queueTrack(trackId)) return;
      editQueue((ids) => appendQueueId(ids, trackId));
    },
    [editQueue, queueTrack]
  );

  useEffect(() => {
    try {
      localStorage.setItem(CURRENT_TRACK_STORAGE_KEY, currentTrackId);
    } catch {
      // ignore storage errors
    }
  }, [currentTrackId]);

  // The position is mirrored into a ref and flushed on a timer (plus when the
  // app is hidden or unmounted): writing localStorage on every timeupdate would
  // mean a synchronous disk-backed write several times per second.
  const resumeSnapshotRef = useRef({ id: currentTrackId, position: currentTime, duration });
  useEffect(() => {
    resumeSnapshotRef.current = { id: currentTrackId, position: currentTime, duration };
  }, [currentTime, currentTrackId, duration]);

  useEffect(() => {
    const flush = () => {
      const { id, position, duration: total } = resumeSnapshotRef.current;
      writeResumePosition(id, position, total);
    };
    const timer = window.setInterval(flush, RESUME_FLUSH_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flush();
    };
  }, []);

  // Desktop shell: hold the OS power-save blocker only while audio is playing.
  useEffect(() => {
    setDesktopPlaybackActive(isPlaying);
  }, [isPlaying]);

  useEffect(() => () => setDesktopPlaybackActive(false), []);

  useEffect(() => {
    try {
      localStorage.setItem(CROSSFADE_STORAGE_KEY, String(crossfadeDuration));
    } catch {
      // ignore storage errors
    }
    engineRef.current?.setCrossfadeDuration(crossfadeDuration);
  }, [crossfadeDuration, engineRef]);

  useEffect(() => {
    try {
      localStorage.setItem(AUTOGAIN_STORAGE_KEY, String(autoGain));
    } catch {
      // ignore storage errors
    }
  }, [autoGain]);

  // Volume and gain stage are deck-wide settings, so they outlive a reload.
  useEffect(() => {
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
    } catch {
      // ignore storage errors
    }
  }, [volume]);

  useEffect(() => {
    try {
      localStorage.setItem(GAIN_MODE_STORAGE_KEY, gainMode);
    } catch {
      // ignore storage errors
    }
  }, [gainMode]);

  // Persisted here so the UI never has to write storage inside a handler.
  useEffect(() => {
    try {
      localStorage.setItem(DEEP_OLED_STORAGE_KEY, deepOledPreference);
    } catch {
      // ignore storage errors
    }
  }, [deepOledPreference]);

  useEffect(() => {
    const baseLufs = currentTrack.loudnessLufs ?? TARGET_LUFS;
    const baseTrim = autoGain
      ? computeAutoGainTrimDb(currentTrack.loudnessLufs, currentTrack.peakDb)
      : 0;
    setPerceivedLufs(baseLufs);
    setAutoGainTrimDb(baseTrim);
    engineRef.current?.syncTrackLoudness(currentTrack, true);
  }, [autoGain, currentTrack, engineRef]);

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
      // The engine is built lazily, on the first play: the saved output device
      // has to be handed to it here, before it opens its first context.
      void engineRef.current.setOutputDevice(outputDeviceId);
      // The graph may be built later (a rate change fades out first), so the
      // rate shown in the UI comes from the engine, not from a read after start.
      engineRef.current.onSampleRateChange((rate, requested) => {
        setSampleRate(rate);
        setRequestedSampleRate(requested);
      });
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
    engineRef,
    eqGains,
    gainMode,
    outputDeviceId,
    pureDirect,
    volume,
  ]);

  const handleNextRef = useRef<() => void>(() => {});
  // A ref, like the advance callback: the library hands this over on every
  // render and the transport callbacks must not be rebuilt for that.
  const onTrackStartedRef = useRef(onTrackStarted);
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
    [setRecentHistory]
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
    [setRecentHistory]
  );

  /**
   * The only way to move the playhead outside the audio clock. The OS anchors
   * its own clock to the position it was last told, so every intentional jump
   * has to move the state and bump `positionRevision` together: a seek, the
   * prev rewind, a restart of the same track (which does not change `track.id`)
   * or a restored resume point. Keeping both halves here means a new jump cannot
   * forget the announcement, and the batch is a single render.
   */
  const jumpTo = useCallback((seconds: number) => {
    setCurrentTime(seconds);
    setPositionRevision((revision) => revision + 1);
  }, []);

  /**
   * A track whose file the last scan could not find cannot be loaded. The queue
   * skips it; handing it to the engine only produced a silent stall.
   */
  // An empty slot has no id and nothing to load: treating it as playable put the
  // deck in a playing state with no source.
  const isPlayable = useCallback(
    (track: Track) => Boolean(track.id) && !track.sourceMissing,
    []
  );

  const resolveTrackSourceRef = useRef(resolveTrackSource);
  resolveTrackSourceRef.current = resolveTrackSource;

  const playTrackById = useCallback(
    (trackId: string, startAt = 0, crossfade = false, fetchedUrl?: string) => {
      const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
      // A missing track is never handed to the engine: playback moves to the
      // next one that can actually play. A playable request keeps its id, so
      // every other path behaves exactly as before.
      const resolvedId = resolvePlayableTrackId({
        queue,
        requestedId: trackId,
        playable: isPlayable,
      });
      if (resolvedId == null) return;

      const target = tracks.find((t) => t.id === resolvedId);
      if (!target || !isPlayable(target)) return;
      // A resume point belongs to the track the caller asked for.
      const resumeAt = resolvedId === trackId ? startAt : 0;

      const objectUrl = fetchedUrl ?? target.objectUrl;
      if (target.sourceType === 'file' && !objectUrl) {
        const resolver = resolveTrackSourceRef.current;
        if (!fetchedUrl && resolver && (target.nativeDocumentId || target.relativePath)) {
          // A reference-only track: read it now and start once the bytes are
          // here, instead of asking the user to link the folder again.
          void resolver(target).then((url) => {
            if (url) {
              playTrackByIdRef.current(trackId, startAt, crossfade, url);
            } else {
              relinkSourcesRef.current?.();
            }
          });
          return;
        }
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
      jumpTo(resumeAt);
      setDuration(target.duration);
      setIsPlaying(true);

      recordRecentPlayback(target.id, resumeAt, activePlaylistId);
      onTrackStartedRef.current(target.id);

      engine.startTrack(
        objectUrl && objectUrl !== target.objectUrl ? { ...target, objectUrl } : target,
        resumeAt,
        () => handleNextRef.current(),
        (t, d) => {
          setCurrentTime(t);
          if (d > 0) setDuration(d);
        },
        crossfade && crossfadeDuration > 0
      );
    },
    [
      activePlaylistId,
      crossfadeDuration,
      currentTime,
      currentTrackId,
      duration,
      getEngine,
      isPlayable,
      jumpTo,
      playbackQueue,
      recordRecentPlayback,
      relinkSourcesRef,
      tracks,
      updateRecentResumePosition,
    ]
  );

  // The resolver path re-enters this function with the fetched URL; a ref keeps
  // that call on the latest closure without making the callback depend on itself.
  const playTrackByIdRef = useRef(playTrackById);
  playTrackByIdRef.current = playTrackById;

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
      queue.some((t) => t.id === shuffleNextId && isPlayable(t))
    ) {
      return;
    }
    // Missing tracks are never staged: the crossfade would preload a file that
    // is not there and the advance would have to drop it anyway.
    const candidates = queue.filter((t) => t.id !== currentTrack.id && isPlayable(t));
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    setShuffleNextId(picked?.id ?? null);
  }, [currentTrack.id, isPlayable, playbackQueue, repeat, shuffle, shuffleNextId, tracks]);

  const upcomingTrack = useMemo((): Track | null => {
    const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
    if (queue.length === 0) return null;
    if (repeat === 'one') return currentTrack;

    if (shuffle && queue.length > 1) {
      const staged = queue.find((t) => t.id === shuffleNextId);
      if (staged && isPlayable(staged)) return staged;
      // A staged pick whose file disappeared falls through to the walk below.
    }

    return findPlayableTrack({
      queue,
      startIndex: queue.findIndex((t) => t.id === currentTrack.id) + 1,
      direction: 1,
      playable: isPlayable,
      wrap: repeat === 'all',
    });
  }, [currentTrack, isPlayable, playbackQueue, repeat, shuffle, shuffleNextId, tracks]);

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

      // The sleep timer owns the automatic advance: at the end of the track, or
      // where the queue would leave the album, the night ends instead of the
      // next song starting over the fade. A manual skip always wins.
      if (!manual && sleepStopsBeforeAdvance(sleepTimer, currentTrack, upcomingTrack)) {
        stopPlayback();
        onSleepStop?.();
        return;
      }

      if (queue.length === 0) {
        stopPlayback();
        return;
      }

      // The decision itself is pure (and unit-tested): this callback only
      // wires it to the engine and the staged shuffle target.
      const targetId = computeNextTrackId({
        queue,
        currentTrackId: currentTrack.id,
        repeat,
        shuffle,
        manual,
        upcomingTrackId: upcomingTrack?.id ?? null,
        playable: isPlayable,
      });

      if (!targetId) {
        stopPlayback();
        return;
      }

      setShuffleNextId(null);
      playTrackById(targetId, 0, isPlaying);
    },
    [
      currentTrack.id,
      engineRef,
      isPlayable,
      isPlaying,
      playbackQueue,
      playTrackById,
      onSleepStop,
      repeat,
      shuffle,
      sleepTimer,
      tracks,
      upcomingTrack,
    ]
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

  useEffect(() => {
    onTrackStartedRef.current = onTrackStarted;
  }, [onTrackStarted]);

  const handlePrev = useCallback(() => {
    if (currentTime > 3) {
      autoCrossfadeFiredRef.current = false;
      jumpTo(0);
      if (isPlaying) {
        getEngine().seek(currentTrack, 0);
      }
      return;
    }
    const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
    if (queue.length === 0) return;
    const idx = queue.findIndex((t) => t.id === currentTrack.id);
    const target = findPlayableTrack({
      queue,
      startIndex: idx <= 0 ? queue.length - 1 : idx - 1,
      direction: -1,
      playable: isPlayable,
    });
    if (!target) return;
    playTrackById(target.id, 0, isPlaying);
  }, [
    currentTime,
    currentTrack,
    getEngine,
    isPlayable,
    isPlaying,
    jumpTo,
    playTrackById,
    playbackQueue,
    tracks,
  ]);

  const handleStepTrack = useCallback(
    (delta: -1 | 1) => {
      const queue = playbackQueue.length > 0 ? playbackQueue : tracks;
      if (queue.length === 0) return;
      const idx = queue.findIndex((t) => t.id === currentTrack.id);

      if (shuffle && queue.length > 1) {
        const candidates = queue.filter((t) => t.id !== currentTrack.id && isPlayable(t));
        if (candidates.length > 0) {
          playTrackById(
            candidates[Math.floor(Math.random() * candidates.length)].id,
            0,
            isPlaying
          );
          return;
        }
        // Every other track is missing: fall back to the sequential walk.
      }

      const baseIdx = idx === -1 ? 0 : idx;
      const target = findPlayableTrack({
        queue,
        startIndex: (baseIdx + delta + queue.length) % queue.length,
        direction: delta,
        playable: isPlayable,
      });
      if (!target) return;
      playTrackById(target.id, 0, isPlaying);
    },
    [currentTrack.id, isPlayable, isPlaying, playTrackById, playbackQueue, shuffle, tracks]
  );

  const startOrResumeCurrent = useCallback(() => {
    if (!isPlayable(currentTrack)) {
      // The current track lost its file: start the next one that can play
      // instead of entering a "playing" state with no audio source.
      playTrackById(currentTrack.id, 0);
      return;
    }
    const engine = getEngine();
    const onEnded = () => handleNextRef.current();
    const onTimeUpdate = (t: number, d: number) => {
      setCurrentTime(t);
      if (d > 0) setDuration(d);
    };
    if (currentTime === 0) {
      engine.startTrack(currentTrack, 0, onEnded, onTimeUpdate);
      // A resume from the middle of a track is not a new play; a start from
      // zero after a pause is.
      onTrackStartedRef.current(currentTrack.id);
    } else {
      engine.resume(currentTrack, currentTime, onEnded, onTimeUpdate);
    }
    setIsPlaying(true);
    recordRecentPlayback(currentTrack.id, currentTime, activePlaylistId);
  }, [
    activePlaylistId,
    currentTime,
    currentTrack,
    getEngine,
    isPlayable,
    playTrackById,
    recordRecentPlayback,
  ]);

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
  }, [isPlaying, currentTrack.sourceType, duration, deepOled.active, engineRef]);

  /**
   * The deck prints `currentTime`, and that clock comes from the audio context:
   * if the OS suspends or interrupts it, the ticker would keep re-emitting the
   * same frozen position while the system's media session (anchored to the last
   * published jump and extrapolated by Android) keeps moving. The engine pauses
   * itself and reports the stall, so the transport stops claiming it plays.
   */
  useEffect(() => {
    const engine = getEngine();
    engine.onClockStall = (position) => {
      setIsPlaying(false);
      setCurrentTime(position);
      updateRecentResumePosition(currentTrack.id, position, duration);
    };
    return () => {
      engine.onClockStall = null;
    };
  }, [currentTrack.id, duration, getEngine, updateRecentResumePosition]);

  /**
   * Hidden panels throttle timers, so coming back to the foreground has to
   * re-anchor the readout on the audio clock instead of waiting for the next
   * coalesced tick to catch up.
   */
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !isPlayingRef.current) return;
      const position = getEngine().getPosition();
      if (position > 0) jumpTo(position);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [getEngine, jumpTo]);

  // Pre-buffer upcoming audio file into standby deck ahead of crossfade / track end
  const isNearEndForPreload =
    duration > 0 && currentTime >= Math.max(0, duration - Math.max(crossfadeDuration + 10, 12));

  useEffect(() => {
    if (!isPlaying || !upcomingTrack || upcomingTrack.sourceType !== 'file') return;
    if (upcomingTrack.id === currentTrack.id && repeat === 'one') return;
    engineRef.current?.preloadNextTrack(upcomingTrack);
  }, [currentTrack.id, engineRef, isNearEndForPreload, isPlaying, repeat, upcomingTrack]);

  /**
   * Gapless: the engine schedules the next file on the context clock, so the
   * seam is armed only while this queue really means to advance into it. A
   * sleep timer that stops at the end, a paused deck or no next file disarms
   * it, and the engine cancels the seam on every other transport command.
   */
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (
      !isPlaying ||
      !upcomingTrack ||
      upcomingTrack.sourceType !== 'file' ||
      sleepStopsBeforeAdvance(sleepTimer, currentTrack, upcomingTrack)
    ) {
      engine.cancelGaplessJoin();
      return;
    }
    engine.scheduleGaplessJoin(upcomingTrack);
    return () => engine.cancelGaplessJoin();
  }, [currentTrack, engineRef, isPlaying, sleepTimer, upcomingTrack]);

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
      // The OS anchors its own clock to the position it was last told, so a
      // seek has to be announced even while playing: `jumpTo` handles both.
      jumpTo(clamped);
      if (isPlayingRef.current) {
        getEngine().seek(currentTrack, clamped);
      }
    },
    [crossfadeDuration, currentTrack, duration, getEngine, jumpTo]
  );

  const handleVolumeChange = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    if (clamped > 0.01) {
      lastNonZeroVolumeRef.current = clamped;
    }
    setVolume(clamped);
    engineRef.current?.setVolume(clamped);
  }, [engineRef]);

  useMediaSession({
    track: currentTrack,
    isPlaying,
    currentTime,
    duration,
    positionRevision,
    onPlay: handleMediaPlay,
    onPause: handleMediaPause,
    onPrev: handlePrev,
    onNext: handleNext,
    onSeek: handleSeek,
  });

  // Android shell only: the native MediaSession mirrors those same handlers, so
  // the lock screen, the Bluetooth buttons and the assistant drive playback.
  useNativeMediaSession({
    track: currentTrack,
    isPlaying,
    currentTime,
    duration,
    positionRevision,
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
      // Synthetic events can target the document or window, which have no
      // getAttribute: treat anything that is not an element as "no target".
      const target = e.target instanceof HTMLElement ? e.target : null;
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
          handleVolumeChange(lastNonZeroVolumeRef.current || DEFAULT_VOLUME);
        }
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        onToggleLyrics();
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
    onToggleLyrics,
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

  /** Used by the library when the stored track is found after a reload. */
  const restoreTrack = useCallback(
    (trackId: string, trackDuration: number) => {
      currentTrackIdRef.current = trackId;
      setCurrentTrackId(trackId);
      setDuration(trackDuration);
      // Come back to where the listener left off instead of 0:00. The engine is
      // untouched here (nothing is loaded yet), so pressing play resumes there.
      jumpTo(readResumePosition(trackId, trackDuration));
    },
    [currentTrackIdRef, jumpTo]
  );

  const handleChangeCrossfadeDuration = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, Math.min(10, Math.round(seconds * 2) / 2));
      setCrossfadeDuration(clamped);
      engineRef.current?.setCrossfadeDuration(clamped);
    },
    [engineRef]
  );

  return {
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
    upcomingTrack,
    playTrackById,
    handleNext,
    /** Stops the player without advancing: what the sleep timer calls at the end. */
    handlePause: pauseCurrent,
    handlePrev,
    handleStepTrack,
    handleTogglePlay,
    handleSeek,
    handleVolumeChange,
    handleSelectGainMode,
    handleCycleGainMode,
    handleToggleAutoGain,
    handleChangeCrossfadeDuration,
    restoreTrack,
    deepOled,
    setDeepOledPreference,
  };
}
