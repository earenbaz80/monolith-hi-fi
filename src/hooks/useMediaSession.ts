import { useEffect, useRef } from 'react';
import { Track } from '../types/audio';

interface UseMediaSessionOptions {
  track: Track;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  /** Bumped by every jump in the playhead (seek, prev rewind, restart). */
  positionRevision: number;
  onPlay: () => void;
  onPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
}

function resolveArtworkUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('blob:') || rawUrl.startsWith('data:')) {
    return rawUrl;
  }
  try {
    return new URL(rawUrl, window.location.origin).href;
  } catch {
    return rawUrl;
  }
}

export function useMediaSession({
  track,
  isPlaying,
  currentTime,
  duration,
  positionRevision,
  onPlay,
  onPause,
  onPrev,
  onNext,
  onSeek,
}: UseMediaSessionOptions): void {
  const callbacksRef = useRef({
    onPlay,
    onPause,
    onPrev,
    onNext,
    onSeek,
    currentTime,
    duration,
  });
  callbacksRef.current = {
    onPlay,
    onPause,
    onPrev,
    onNext,
    onSeek,
    currentTime,
    duration,
  };

  const lastPositionSyncAtRef = useRef<number>(0);
  const lastPositionRevisionRef = useRef<number>(positionRevision);

  // Register Android/OS lockscreen & headset media actions once
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    const actions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => callbacksRef.current.onPlay()],
      ['pause', () => callbacksRef.current.onPause()],
      ['stop', () => callbacksRef.current.onPause()],
      ['previoustrack', () => callbacksRef.current.onPrev()],
      ['nexttrack', () => callbacksRef.current.onNext()],
      [
        'seekbackward',
        (details) => {
          const offset = details.seekOffset ?? 10;
          const nextTime = Math.max(0, callbacksRef.current.currentTime - offset);
          callbacksRef.current.onSeek(nextTime);
        },
      ],
      [
        'seekforward',
        (details) => {
          const offset = details.seekOffset ?? 10;
          const nextTime = Math.min(
            callbacksRef.current.duration || 0,
            callbacksRef.current.currentTime + offset
          );
          callbacksRef.current.onSeek(nextTime);
        },
      ],
      [
        'seekto',
        (details) => {
          if (typeof details.seekTime !== 'number' || !Number.isFinite(details.seekTime)) return;
          const clamped = Math.max(
            0,
            Math.min(callbacksRef.current.duration || details.seekTime, details.seekTime)
          );
          callbacksRef.current.onSeek(clamped);
        },
      ],
    ];

    for (const [action, handler] of actions) {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Some WebViews/browsers do not support all optional actions
      }
    }

    return () => {
      for (const [action] of actions) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          // ignore cleanup error
        }
      }
    };
  }, []);

  // Sync MediaMetadata (title, artist, album, cover artwork)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof MediaMetadata === 'undefined') return;

    const artwork: MediaImage[] = track.coverUrl
      ? [
          { src: resolveArtworkUrl(track.coverUrl), sizes: '512x512' },
          { src: resolveArtworkUrl(track.coverUrl), sizes: '256x256' },
        ]
      : [];

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork,
      });
    } catch {
      // ignore unsupported metadata fields
    }
  }, [track.id, track.title, track.artist, track.album, track.coverUrl]);

  // Sync playbackState ('playing' | 'paused')
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // ignore
    }
  }, [isPlaying]);

  // Sync positionState for Android lockscreen & notification scrub bar (throttled ~1s)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setPositionState !== 'function') return;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const now = performance.now();
    const isInitialOrReset = currentTime === 0;
    // A jump moves the position under the system's feet: the anchor it
    // extrapolates from is stale until it hears about it, so a jump always lands.
    const isJump = lastPositionRevisionRef.current !== positionRevision;
    lastPositionRevisionRef.current = positionRevision;
    // The rest of the time the position ticks four times a second, so it is
    // throttled; a paused deck never ticks and gets here only on a seek.
    const throttled =
      isPlaying && !isInitialOrReset && !isJump && now - lastPositionSyncAtRef.current < 900;
    if (throttled) return;
    lastPositionSyncAtRef.current = now;

    try {
      ms.setPositionState({
        duration,
        // playbackRate must be > 0 (0 is rejected by the Media Session spec),
        // otherwise the scrub bar never updates while paused.
        playbackRate: 1,
        position: Math.max(0, Math.min(duration, currentTime)),
      });
    } catch {
      // ignore invalid state errors
    }
  }, [currentTime, duration, isPlaying, positionRevision, track.id]);
}
