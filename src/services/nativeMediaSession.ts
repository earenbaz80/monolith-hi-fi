import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { Track } from '../types/audio';

/**
 * Android's MediaSession, exposed by the bundled Capacitor plugin.
 *
 * A WebView does not publish a session to the system by itself, so without this
 * bridge the lock screen, the Bluetooth (AVRCP) buttons and the voice assistant
 * have nothing to drive on the installed app. The native side only mirrors what
 * is playing and forwards the commands; every decision stays in the web layer.
 */
interface NativeMediaSessionPayload {
  title: string;
  artist: string;
  album: string;
  playing: boolean;
  /** Seconds. */
  position: number;
  /** Seconds. */
  duration: number;
}

export interface NativeMediaAction {
  action: 'play' | 'pause' | 'stop' | 'next' | 'prev' | 'seek';
  /** Seconds, only present for `seek`. */
  seekTime?: number;
}

interface NativeMediaSessionPlugin {
  update(options: NativeMediaSessionPayload): Promise<void>;
  clear(): Promise<void>;
  addListener(
    eventName: 'mediaAction',
    listener: (data: NativeMediaAction) => void
  ): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<NativeMediaSessionPlugin>('NativeMediaSession');

/** True only in the Android shell: iOS and the web have no native session here. */
export function isNativeMediaSessionAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function updateNativeMediaSession(
  track: Pick<Track, 'title' | 'artist' | 'album'>,
  isPlaying: boolean,
  currentTime: number,
  duration: number
): void {
  if (!isNativeMediaSessionAvailable()) return;
  void plugin
    .update({
      title: track.title,
      artist: track.artist,
      album: track.album,
      playing: isPlaying,
      position: Math.max(0, currentTime),
      duration: Math.max(0, duration),
    })
    .catch(() => {
      // A refused update must never interrupt playback; the session keeps the
      // last state it was given.
    });
}

export function clearNativeMediaSession(): void {
  if (!isNativeMediaSessionAvailable()) return;
  void plugin.clear().catch(() => {});
}

export async function onNativeMediaAction(
  listener: (data: NativeMediaAction) => void
): Promise<PluginListenerHandle | null> {
  if (!isNativeMediaSessionAvailable()) return null;
  try {
    return await plugin.addListener('mediaAction', listener);
  } catch {
    return null;
  }
}
