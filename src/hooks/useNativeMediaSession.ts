import { useEffect, useRef } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import type { Track } from '../types/audio';
import {
  clearNativeMediaSession,
  isNativeMediaSessionAvailable,
  onNativeMediaAction,
  updateNativeMediaSession,
} from '../services/nativeMediaSession';

interface UseNativeMediaSessionOptions {
  track: Track;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  /** Bumped by every jump in the playhead: the system's anchor has to follow it. */
  positionRevision: number;
  onPlay: () => void;
  onPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
}

/**
 * The system draws the notification bar by extrapolating from the last
 * published position, so an anchor that only moves on track/state changes is
 * read as "playing from 0:00" long after the deck has moved on. The web session
 * re-anchors every ~900 ms because that call is local; the bridge costs an IPC
 * round trip plus an artwork lookup, so it re-anchors every five seconds and
 * once more as soon as the shell is back in front, which is when the throttled
 * WebView timers have let the anchor fall behind.
 */
const POSITION_RESYNC_MS = 5000;

/**
 * Keeps the Android MediaSession in sync and routes its commands to the same
 * handlers as the keyboard and the deck.
 *
 * Only the Android shell has a native session: the browser path is covered by
 * `useMediaSession` (the Web Media Session API), which is what a PWA, Chrome
 * and Electron use.
 */
export function useNativeMediaSession({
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
}: UseNativeMediaSessionOptions): void {
  const callbacksRef = useRef({ onPlay, onPause, onPrev, onNext, onSeek });
  callbacksRef.current = { onPlay, onPause, onPrev, onNext, onSeek };

  const available = isNativeMediaSessionAvailable();

  const latestRef = useRef({ track, isPlaying, currentTime, duration });
  latestRef.current = { track, isPlaying, currentTime, duration };

  // One listener for the lifetime of the shell: the native side can deliver a
  // command while a callback has already changed, so it reads the ref.
  useEffect(() => {
    if (!available) return;
    let handle: PluginListenerHandle | null = null;
    let disposed = false;

    void onNativeMediaAction((data) => {
      const callbacks = callbacksRef.current;
      if (data.action === 'play') {
        callbacks.onPlay();
      } else if (data.action === 'pause' || data.action === 'stop') {
        callbacks.onPause();
      } else if (data.action === 'next') {
        callbacks.onNext();
      } else if (data.action === 'prev') {
        callbacks.onPrev();
      } else if (data.action === 'seek' && typeof data.seekTime === 'number') {
        callbacks.onSeek(data.seekTime);
      }
    }).then((registered) => {
      if (disposed) {
        void registered?.remove();
      } else {
        handle = registered;
      }
    });

    return () => {
      disposed = true;
      void handle?.remove();
    };
  }, [available]);

  useEffect(() => {
    if (!available) return;
    updateNativeMediaSession(track, isPlaying, currentTime, duration);
    // currentTime is not a dependency: it ticks four times a second while
    // playing and the system extrapolates on its own. A jump in the playhead
    // bumps `positionRevision`, which re-publishes the position whether the deck
    // is running or paused, so the system's anchor never stays behind.
  }, [
    available,
    track.id,
    track.title,
    track.artist,
    track.album,
    // A local file's cover is resolved after the track is selected, so the art
    // arrives in a later render and has to reach the notification too.
    track.coverUrl,
    isPlaying,
    duration,
    positionRevision,
  ]);

  // Re-anchor the position while playing and on returning to the foreground.
  useEffect(() => {
    if (!available) return;
    const resync = () => {
      const state = latestRef.current;
      updateNativeMediaSession(state.track, state.isPlaying, state.currentTime, state.duration);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') resync();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = isPlaying ? window.setInterval(resync, POSITION_RESYNC_MS) : null;
    return () => {
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [available, isPlaying]);

  useEffect(
    () => () => {
      if (available) clearNativeMediaSession();
    },
    [available]
  );
}
