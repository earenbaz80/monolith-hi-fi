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
  onPlay: () => void;
  onPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
}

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
  onPlay,
  onPause,
  onPrev,
  onNext,
  onSeek,
}: UseNativeMediaSessionOptions): void {
  const callbacksRef = useRef({ onPlay, onPause, onPrev, onNext, onSeek });
  callbacksRef.current = { onPlay, onPause, onPrev, onNext, onSeek };

  const available = isNativeMediaSessionAvailable();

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

  // The system extrapolates the position while playing, so a tick does not need
  // to reach it. A paused deck never ticks: a seek there would otherwise leave
  // the lock screen on the old position until playback resumed.
  const pausedPosition = isPlaying ? -1 : Math.round(currentTime * 10);

  useEffect(() => {
    if (!available) return;
    updateNativeMediaSession(track, isPlaying, currentTime, duration);
    // currentTime is not a dependency while playing: it ticks four times a
    // second. `pausedPosition` is the same value quantised to a tenth of a
    // second, and it only moves when a paused deck is seeked.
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
    pausedPosition,
  ]);

  useEffect(
    () => () => {
      if (available) clearNativeMediaSession();
    },
    [available]
  );
}
